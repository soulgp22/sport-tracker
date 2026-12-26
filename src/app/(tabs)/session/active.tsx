import { useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter, useNavigation } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import {
  getRestAfterSet,
  hasStartableExercise,
  useActiveSessionStore,
} from '../../../store/activeSessionStore';
import { useRestTimer } from '../../../hooks/useRestTimer';
import { RestTimerModal } from '../../../components/session/RestTimerModal';
import { ExerciseDetailView } from '../../../components/exercises/ExerciseDetailView';
import { ExerciseThumbnail } from '../../../components/exercises/ExerciseThumbnail';
import { AnimatedExerciseImage } from '../../../components/exercises/AnimatedExerciseImage';
import { Button } from '../../../components/ui/Button';
import { appAlert } from '../../../components/ui/AppDialog';
import { TextInput } from '../../../components/ui/TextInput';
import { useExerciseCatalogStore } from '../../../store/exerciseCatalogStore';
import {
  getExerciseDisplayName,
  translateEquipment,
  translateMuscle,
} from '../../../constants/exerciseI18n';
import { isExerciseCompatibleWithProfile } from '../../../constants/equipmentProfiles';
import { useColors } from '../../../theme/useColors';
import { fonts } from '../../../theme/fonts';
import { makeShadows, radius, spacing } from '../../../theme/tokens';
import { type ThemeColors } from '../../../theme/palettes';
import { keyboardAvoidingBehavior, keyboardVerticalOffset } from '../../../constants/keyboard';
import { getRelatedExerciseIds } from '../../../lib/exerciseRelations';
import { parseDecimalInput, parseIntegerInput } from '../../../lib/parseNumberInput';
import {
  buildPerformanceNotificationInsight,
  schedulePerformanceNotification,
} from '../../../lib/performanceNotifications';
import {
  buildPerformanceSnapshot,
  evaluateBadgeUnlocks,
} from '../../../lib/performanceEngine';
import { maybeRequestStoreReview, REVIEW_PROMPT_DELAY_MS } from '../../../lib/storeReview';
import { useBodyWeightStore } from '../../../store/bodyWeightStore';
import { useTranslation } from '../../../i18n/useTranslation';
import { useLanguageStore } from '../../../store/languageStore';
import { usePerformanceStore } from '../../../store/performanceStore';
import { useSessionStore } from '../../../store/sessionStore';
import type { LoggedSet, SessionExercise } from '../../../types';

function fmt(secs: number) {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function SessionLogBar({
  exercise,
  loggedSet,
  setIndex,
  onSubmit,
}: {
  exercise: SessionExercise;
  loggedSet: LoggedSet;
  setIndex: number;
  onSubmit: (actualReps: number, actualWeight: number) => void;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { t, language } = useTranslation();
  const [reps, setReps] = useState(() =>
    String(loggedSet.completed ? loggedSet.actualReps : loggedSet.targetReps)
  );
  const [weight, setWeight] = useState(() =>
    String(loggedSet.completed ? loggedSet.actualWeight : loggedSet.targetWeight)
  );
  // Erreurs montrees apres un appui seulement : un champ qu'on vide pour
  // retaper une valeur n'est pas encore une erreur.
  const [showErrors, setShowErrors] = useState(false);
  const parsedReps = parseIntegerInput(reps);
  const parsedWeight = parseDecimalInput(weight);
  const catalogExercise = useExerciseCatalogStore((s) => s.getById(exercise.exerciseId));
  const exerciseName = catalogExercise
    ? getExerciseDisplayName(catalogExercise, language)
    : exercise.exerciseName;

  const handleSubmit = () => {
    // Champ vide ou illisible : on le signale au lieu d'enregistrer 0.
    if (parsedReps === null || parsedWeight === null) {
      setShowErrors(true);
      return;
    }
    setShowErrors(false);
    onSubmit(parsedReps, parsedWeight);
  };

  return (
    <View
      style={[
        styles.logBar,
        // Le fond de la barre se prolonge derrière la barre de navigation
        // système : l'inset bas s'ajoute au padding de contenu existant, les
        // champs de saisie restent au-dessus de la zone système.
        { paddingBottom: insets.bottom + spacing.sm },
      ]}>
      <Text style={styles.logTitle} numberOfLines={1}>
        {t('session.logTitle', { name: exerciseName, index: setIndex + 1, total: exercise.sets.length })}
      </Text>
      <View style={styles.logRow}>
        <View style={styles.logField}>
          <Text style={styles.logFieldLabel}>{t('session.reps')}</Text>
          <TextInput
            value={reps}
            onChangeText={setReps}
            accessibilityLabel={t('session.reps')}
            keyboardType="number-pad"
            selectTextOnFocus
            style={[styles.logInput, showErrors && parsedReps === null && styles.logInputInvalid]}
          />
        </View>
        <View style={styles.logField}>
          <Text style={styles.logFieldLabel}>{t('progress.weightPlaceholder')}</Text>
          <TextInput
            value={weight}
            onChangeText={setWeight}
            accessibilityLabel={t('progress.weightPlaceholder')}
            keyboardType="decimal-pad"
            selectTextOnFocus
            style={[styles.logInput, showErrors && parsedWeight === null && styles.logInputInvalid]}
          />
        </View>
        <Button
          title={loggedSet.completed ? t('common.edit') : t('session.logButton')}
          onPress={handleSubmit}
          style={styles.logBtn}
        />
      </View>
      {/* Sous la rangee, et non sous le champ : les deux saisies et le bouton restent alignes. */}
      {showErrors && (parsedReps === null || parsedWeight === null) ? (
        <Text style={styles.logError} accessibilityLiveRegion="polite">
          {t('common.invalidNumber')}
        </Text>
      ) : null}
    </View>
  );
}

export default function ActiveSessionScreen() {
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { t, language } = useTranslation();
  const router = useRouter();
  const navigation = useNavigation();
  const leavingRef = useRef(false);

  // Plein écran pendant l'effort : la tab bar disparaît le temps de la séance
  // et revient dès qu'on quitte cet écran.
  useEffect(() => {
    const parent = navigation.getParent();
    parent?.setOptions({ tabBarStyle: { display: 'none' } });
    return () => parent?.setOptions({ tabBarStyle: undefined });
  }, [navigation]);
  const active = useActiveSessionStore((s) => s.active);
  const logSet = useActiveSessionStore((s) => s.logSet);
  const setRestTimer = useActiveSessionStore((s) => s.setRestTimer);
  const clearRestTimer = useActiveSessionStore((s) => s.clearRestTimer);
  const setActivePointer = useActiveSessionStore((s) => s.setActivePointer);
  const swapExercise = useActiveSessionStore((s) => s.swapExercise);
  const restTimerActive = useActiveSessionStore((s) => s.active?.restTimerActive ?? false);
  const restTimerMinimized = useActiveSessionStore((s) => s.active?.restTimerMinimized ?? false);
  const minimizeRestTimer = useActiveSessionStore((s) => s.minimizeRestTimer);
  const finishSession = useActiveSessionStore((s) => s.finishSession);
  const cancelSession = useActiveSessionStore((s) => s.cancelSession);
  const getCatalogExercise = useExerciseCatalogStore((s) => s.getById);

  useRestTimer();

  const [elapsed, setElapsed] = useState(0);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [replacementExerciseIndex, setReplacementExerciseIndex] = useState<number | null>(null);
  const [mediaUnavailable, setMediaUnavailable] = useState<Record<string, true>>({});

  const exIdx = active?.currentExerciseIndex ?? 0;
  const setIdx = active?.currentSetIndex ?? 0;
  const currentEx = active?.exercises[exIdx];
  const currentSet = currentEx?.sets[setIdx];

  const restSetIndex = currentSet?.completed
    ? currentEx?.sets.findIndex((set) => !set.completed) ?? -1
    : setIdx;
  const restSet = restSetIndex >= 0 ? currentEx?.sets[restSetIndex] : undefined;
  const restExerciseCatalog = currentEx ? getCatalogExercise(currentEx.exerciseId) : undefined;
  const restExerciseName = restSet && currentEx
    ? restExerciseCatalog
      ? getExerciseDisplayName(restExerciseCatalog, language)
      : currentEx.exerciseName
    : undefined;
  const previousSet = active?.exercises
    .flatMap((exercise) => exercise.sets)
    .filter((set) => set.completed)
    .reduce<typeof currentSet>((latest, set) => {
      if (!latest) return set;
      if (!latest.completedAt) return set;
      if (!set.completedAt) return latest;
      return set.completedAt > latest.completedAt ? set : latest;
    }, undefined);

  // Redirige si plus de séance active (dans un effet, jamais pendant le render).
  // Quand la sortie est volontaire (fin ou annulation), leavingRef est déjà à true
  // et la redirection est assurée par le handler : on évite un second replace.
  useEffect(() => {
    if (!active && !leavingRef.current) router.replace('/(tabs)/session');
  }, [active, router]);

  // Filet de securite : une seance sans aucune serie n'a rien a afficher et
  // bloquait l'utilisateur sur un ecran vide, sans bouton pour en sortir.
  const isEmptySession = active !== null && !hasStartableExercise(active);
  useEffect(() => {
    if (!isEmptySession) return;
    leavingRef.current = true;
    cancelSession();
    router.replace('/(tabs)/session');
  }, [isEmptySession, cancelSession, router]);

  // Chrono
  useEffect(() => {
    if (!active) return;
    const start = new Date(active.startedAt).getTime();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [active]);

  if (!active || !currentEx || !currentSet) return null;

  const completedSets = active.exercises.reduce(
    (sum, ex) => sum + ex.sets.filter((s) => s.completed).length,
    0
  );
  const totalSets = active.exercises.reduce((sum, ex) => sum + ex.sets.length, 0);

  const currentCatalogExercise = currentEx
    ? getCatalogExercise(currentEx.exerciseId)
    : undefined;
  const currentExerciseName = currentCatalogExercise
    ? getExerciseDisplayName(currentCatalogExercise, language)
    : currentEx.exerciseName;
  const currentExerciseMeta = currentCatalogExercise
    ? `${translateMuscle(currentCatalogExercise.target, language)} · ${translateEquipment(currentCatalogExercise.equipment, language)}`
    : undefined;

  const selectExercise = (ei: number) => {
    const ex = active.exercises[ei];
    const firstPending = ex.sets.findIndex((s) => !s.completed);
    setActivePointer(ei, firstPending < 0 ? ex.sets.length - 1 : firstPending);
  };

  const handleLogSet = (actualReps: number, actualWeight: number) => {
    const alreadyDone = currentSet.completed;
    const restSeconds = getRestAfterSet(active, exIdx, setIdx);
    logSet(exIdx, setIdx, actualReps, actualWeight);
    if (restSeconds > 0) setRestTimer(restSeconds);
    else if (!alreadyDone) clearRestTimer();
  };

  const handleFinish = () => {
    // Aucune serie validee : il n'y a rien a enregistrer, seulement a abandonner.
    if (completedSets === 0) {
      handleCancel();
      return;
    }
    appAlert(t('session.finishTitle'), t('session.finishMessage'), [
      { text: t('session.continue'), style: 'cancel' },
      {
        text: t('session.finishButton'),
        style: 'destructive',
        onPress: () => {
          leavingRef.current = true;
          const previousSessions = useSessionStore.getState().sessions.filter(
            (storedSession) => storedSession.id !== active.id
          );
          const session = finishSession();
          if (session) {
            const profile = usePerformanceStore.getState();
            const bodyweightEntries = useBodyWeightStore.getState().entries;
            const snapshot = buildPerformanceSnapshot(
              useSessionStore.getState().sessions,
              bodyweightEntries,
              profile
            );
            const newBadgeIds = evaluateBadgeUnlocks(
              snapshot.badgeMetrics,
              profile.unlockedBadges.map((badge) => badge.id)
            );
            if (newBadgeIds.length > 0) profile.unlockBadges(newBadgeIds, session.date);
            if (profile.notificationsEnabled) {
              const insight = buildPerformanceNotificationInsight({
                previousSessions,
                session,
                bodyweightEntries,
                profile,
                language: useLanguageStore.getState().language,
              });
              if (insight) void schedulePerformanceNotification(insight);
            }
            router.replace('/(tabs)/progress?tab=sessions' as never);
            // Moment positif : demande d'avis Google, une fois l'écran Stats affiché.
            const completedSessions = useSessionStore.getState().sessions.length;
            setTimeout(() => {
              void maybeRequestStoreReview(completedSessions);
            }, REVIEW_PROMPT_DELAY_MS);
          }
        },
      },
    ]);
  };

  const handleCancel = () => {
    appAlert(t('session.cancelSessionTitle'), t('session.cancelSessionMessage'), [
      { text: t('session.no'), style: 'cancel' },
      { text: t('session.yes'), style: 'destructive', onPress: () => { leavingRef.current = true; cancelSession(); router.replace('/(tabs)/session'); } },
    ]);
  };

  const replacementExercise =
    replacementExerciseIndex !== null ? active.exercises[replacementExerciseIndex] : null;
  const replacementAlternatives = replacementExercise
    ? Array.from(
        new Set([
          ...(replacementExercise.alternativeExerciseIds ?? []),
          ...getRelatedExerciseIds(
            replacementExercise.exerciseId,
            active.equipmentProfileId ?? 'full-gym',
            6
          ),
        ])
      ).filter((exerciseId) => exerciseId !== replacementExercise.exerciseId)
        .filter((exerciseId) => {
          const candidate = getCatalogExercise(exerciseId);
          return (
            candidate &&
            isExerciseCompatibleWithProfile(candidate, active.equipmentProfileId ?? 'full-gym')
          );
        })
    : [];

  const closeReplacementModal = () => {
    setReplacementExerciseIndex(null);
  };

  const handleSwapExercise = (alternativeId: string) => {
    if (replacementExerciseIndex === null) return;
    swapExercise(replacementExerciseIndex, alternativeId);
    closeReplacementModal();
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <KeyboardAvoidingView
        style={styles.keyboardAvoiding}
        behavior={keyboardAvoidingBehavior}
        keyboardVerticalOffset={keyboardVerticalOffset}>
        {/* En-tête : chrono + position à gauche, bouton Terminer à droite */}
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <Text style={styles.headerKicker}>
              {t('session.activeHeaderKicker', { time: fmt(elapsed) })}
            </Text>
            <Text style={styles.headerTitle}>
              {t('session.exercisePosition', { position: exIdx + 1 })}
            </Text>
          </View>
          <View style={styles.headerActions}>
            <TouchableOpacity
              onPress={handleCancel}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('session.cancelSessionTitle')}
              style={styles.headerBtn}>
              <Ionicons name="close" size={22} color={c.textSecondary} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={handleFinish}
              accessibilityRole="button"
              style={styles.finishButton}>
              <Text style={styles.finishButtonLabel}>{t('session.finishButton')}</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Exercice courant */}
        <View style={styles.currentSection}>
          <Text style={styles.currentTitle}>
            {currentExerciseName || t('session.exerciseFallback', { index: exIdx + 1 })}
          </Text>
          {currentExerciseMeta ? (
            <Text style={styles.currentMeta}>{currentExerciseMeta}</Text>
          ) : null}
        </View>

        {/* Visuel de l'exercice */}
        {currentEx && !mediaUnavailable[currentEx.exerciseId] ? (
          <View style={styles.visualBlock}>
            <AnimatedExerciseImage
              id={currentEx.exerciseId}
              animate
              style={styles.visualMedia}
              accessibilityLabel={currentExerciseName}
              onUnavailable={() =>
                setMediaUnavailable((previous) =>
                  previous[currentEx.exerciseId]
                    ? previous
                    : { ...previous, [currentEx.exerciseId]: true },
                )
              }
            />
          </View>
        ) : null}

        {/* Progress bar */}
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${totalSets > 0 ? (completedSets / totalSets) * 100 : 0}%` }]} />
        </View>
        <Text style={styles.progressLabel}>{t('session.progressLabel', { done: completedSets, total: totalSets })}</Text>

        {/* Exercise list (ordre libre : tape un exo ou une série) */}
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {active.exercises.map((ex, ei) => {
            const catalogExercise = getCatalogExercise(ex.exerciseId);
            const exerciseName = catalogExercise
              ? getExerciseDisplayName(catalogExercise, language)
              : ex.exerciseName;
            const exDone = ex.sets.every((s) => s.completed);
            const isCurrentEx = ei === exIdx;
            const hasAlternatives =
              (ex.alternativeExerciseIds ?? []).some((alternativeId) => {
                const candidate = getCatalogExercise(alternativeId);
                return (
                  candidate &&
                  alternativeId !== ex.exerciseId &&
                  isExerciseCompatibleWithProfile(candidate, active.equipmentProfileId ?? 'full-gym')
                );
              }) ||
              getRelatedExerciseIds(ex.exerciseId, active.equipmentProfileId ?? 'full-gym', 1).length > 0;
            return (
              <TouchableOpacity
                key={ei}
                activeOpacity={0.85}
                onPress={() => selectExercise(ei)}
                style={[styles.exSection, isCurrentEx && styles.exSectionActive]}>
                <View style={styles.exRow}>
                  <Text style={[styles.exName, isCurrentEx && styles.exNameActive]} numberOfLines={1}>
                    {exerciseName || t('session.exerciseFallback', { index: ei + 1 })}
                  </Text>
                  {exDone ? <Ionicons name="checkmark-circle" size={18} color={c.success} /> : null}
                  {hasAlternatives && !exDone ? (
                    <TouchableOpacity
                      onPress={(event) => {
                        event.stopPropagation();
                        setReplacementExerciseIndex(ei);
                      }}
                      hitSlop={8}
                      accessibilityRole="button"
                      style={styles.replaceBtn}>
                      <Ionicons name="swap-horizontal" size={16} color={c.primary} />
                      <Text style={styles.replaceLabel}>{t('session.replace')}</Text>
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity
                    onPress={() => setDetailId(ex.exerciseId)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t('session.infoA11y', { name: exerciseName })}
                    style={styles.infoBtn}>
                    <Ionicons name="information-circle-outline" size={20} color={c.primary} />
                  </TouchableOpacity>
                </View>
                <View style={styles.setsRow}>
                  {ex.sets.map((s, si) => {
                    const isActive = ei === exIdx && si === setIdx;
                    return (
                      <TouchableOpacity
                        key={si}
                        onPress={() => setActivePointer(ei, si)}
                        accessibilityRole="button"
                        accessibilityLabel={t(s.completed ? 'session.setDoneA11y' : 'session.setA11y', {
                          index: si + 1,
                        })}
                        accessibilityState={{ selected: isActive }}
                        style={[styles.setBubble, s.completed && styles.setBubbleDone, isActive && styles.setBubbleActive]}>
                        <Text style={[styles.setBubbleText, s.completed && styles.setBubbleTextDone, isActive && styles.setBubbleTextActive]}>
                          {si + 1}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Barre de log FIXE en bas — toujours accessible */}
        <SessionLogBar
          key={`${currentEx.exerciseId}-${exIdx}-${setIdx}-${currentSet.completedAt ?? 'pending'}`}
          exercise={currentEx}
          loggedSet={currentSet}
          setIndex={setIdx}
          onSubmit={handleLogSet}
        />
      </KeyboardAvoidingView>

      <RestTimerModal
        visible={restTimerActive && !restTimerMinimized}
        onDismiss={() => {}}
        onMinimize={minimizeRestTimer}
        exerciseName={restExerciseName}
        currentSetNumber={restSet ? restSetIndex + 1 : undefined}
        totalSets={currentEx.sets.length}
        completedSets={currentEx.sets.filter((set) => set.completed).length}
        targetWeight={restSet?.targetWeight}
        targetReps={restSet?.targetReps}
        previousWeight={previousSet?.actualWeight}
        previousReps={previousSet?.actualReps}
      />

      <Modal visible={!!detailId} animationType="slide" onRequestClose={() => setDetailId(null)}>
        {detailId ? <ExerciseDetailView id={detailId} onClose={() => setDetailId(null)} /> : null}
      </Modal>

      <Modal
        visible={replacementExerciseIndex !== null}
        animationType="slide"
        onRequestClose={closeReplacementModal}>
        <SafeAreaView style={styles.replacementSafe} edges={['top', 'bottom']}>
          <View style={styles.replacementHeader}>
            <TouchableOpacity
              onPress={closeReplacementModal}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('common.close')}
              style={styles.headerBtn}>
              <Ionicons name="close" size={24} color={c.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.replacementTitle}>{t('session.replaceTitle')}</Text>
            <View style={{ width: 36 }} />
          </View>
          <ScrollView contentContainerStyle={styles.replacementList}>
            {replacementAlternatives.map((alternativeId) => {
              const alternative = getCatalogExercise(alternativeId);
              const selected = alternativeId === replacementExercise?.exerciseId;
              const alternativeName = alternative
                ? getExerciseDisplayName(alternative, language)
                : t('session.unknownExercise');
              return (
                <TouchableOpacity
                  key={alternativeId}
                  style={[styles.replacementRow, selected && styles.replacementRowSelected]}
                  onPress={() => handleSwapExercise(alternativeId)}
                  accessibilityRole="button"
                  activeOpacity={0.75}>
                  <ExerciseThumbnail id={alternativeId} size={54} />
                  <View style={styles.replacementBody}>
                    <Text style={styles.replacementName} numberOfLines={2}>
                      {alternativeName}
                    </Text>
                    {alternative ? (
                      <Text style={styles.replacementMeta} numberOfLines={1}>
                        {translateMuscle(alternative.target, language)} · {translateEquipment(alternative.equipment, language)}
                      </Text>
                    ) : null}
                  </View>
                  <Ionicons
                    name={selected ? 'checkmark-circle' : 'chevron-forward'}
                    size={20}
                    color={selected ? c.primary : c.textMuted}
                  />
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const makeStyles = (c: ThemeColors) => {
  const shadows = makeShadows(c);
  return StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  keyboardAvoiding: { flex: 1 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: spacing.sm,
    paddingBottom: 10,
    borderBottomWidth: 2,
    borderBottomColor: c.border,
  },
  headerBtn: { width: 40, height: 40, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1, minWidth: 0 },
  headerKicker: {
    fontFamily: fonts.sans,
    fontSize: 10,
    lineHeight: 13,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    color: c.textSecondary,
  },
  headerTitle: {
    fontFamily: fonts.serifBold,
    fontSize: 14,
    lineHeight: 18,
    marginTop: 2,
    color: c.textPrimary,
  },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  finishButton: {
    minHeight: 44,
    paddingHorizontal: spacing.sm,
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
  },
  finishButtonLabel: {
    fontFamily: fonts.serifBold,
    fontSize: 11,
    lineHeight: 15,
    letterSpacing: 0.88,
    textTransform: 'uppercase',
    color: c.textPrimary,
  },
  currentSection: {
    paddingHorizontal: 20,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  currentTitle: {
    fontFamily: fonts.serifBold,
    fontSize: 30,
    lineHeight: 34,
    color: c.textPrimary,
  },
  currentMeta: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 4,
    color: c.textSecondary,
  },
  visualBlock: {
    height: 150,
    marginHorizontal: 20,
    backgroundColor: c.surfaceAlt,
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  visualMedia: {
    flex: 1,
    borderRadius: radius.lg,
    backgroundColor: c.surfaceAlt,
  },
  progressTrack: { height: 6, borderRadius: radius.pill, backgroundColor: c.border, marginHorizontal: 20 },
  progressFill: { height: 6, borderRadius: radius.pill, backgroundColor: c.secondary },
  progressLabel: { fontSize: 12, color: c.textMuted, paddingHorizontal: 20, marginTop: spacing.xxs },
  content: { paddingBottom: spacing.md },
  exSection: {
    paddingHorizontal: 20,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: c.border,
    opacity: 0.65,
  },
  exSectionActive: { opacity: 1, borderTopWidth: 2, borderTopColor: c.primary },
  exRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: spacing.sm },
  infoBtn: { padding: spacing.xxs, minWidth: 36, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
  replaceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: c.accentSoft,
  },
  replaceLabel: { fontSize: 12, fontFamily: fonts.sansSemi, color: c.primary },
  exName: { fontSize: 15, fontFamily: fonts.sansSemi, color: c.textPrimary, flex: 1 },
  exNameActive: { color: c.textPrimary },
  setsRow: { flexDirection: 'row', gap: spacing.xs, flexWrap: 'wrap' },
  setBubble: { width: 40, height: 40, borderRadius: radius.pill, backgroundColor: c.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
  setBubbleDone: { backgroundColor: c.success },
  setBubbleActive: { backgroundColor: c.accentSoft, borderWidth: 2, borderColor: c.primary },
  setBubbleText: { fontSize: 14, fontFamily: fonts.sansSemi, color: c.textSecondary },
  setBubbleTextDone: { color: c.primaryText },
  setBubbleTextActive: { color: c.primary },
  logBar: {
    backgroundColor: c.surface,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
    gap: spacing.xs,
    ...shadows.raised,
  },
  logTitle: { fontSize: 14, fontFamily: fonts.sansBold, color: c.textPrimary },
  logRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  logField: { flex: 1, gap: spacing.xxs },
  logFieldLabel: { fontSize: 11, fontFamily: fonts.sansSemi, color: c.textSecondary, textTransform: 'uppercase' },
  logInput: { textAlign: 'center', fontSize: 18, fontFamily: fonts.sansBold },
  logInputInvalid: { borderColor: c.danger },
  logError: { fontSize: 13, fontFamily: fonts.sans, color: c.danger },
  logBtn: { paddingHorizontal: 18 },
  replacementSafe: { flex: 1, backgroundColor: c.bg },
  replacementHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  replacementTitle: { flex: 1, fontSize: 18, fontFamily: fonts.sansBold, color: c.textPrimary, textAlign: 'center' },
  replacementList: { padding: spacing.md, gap: spacing.sm },
  replacementRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: c.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    padding: spacing.md,
    ...shadows.card,
  },
  replacementRowSelected: { borderWidth: 2, borderColor: c.primary },
  replacementBody: { flex: 1, gap: spacing.xxs },
  replacementName: { fontSize: 15, fontFamily: fonts.sansBold, color: c.textPrimary },
  replacementMeta: { fontSize: 12, color: c.textSecondary },
  });
};
