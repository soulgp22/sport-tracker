import { useEffect, useMemo, useState } from 'react';
import {
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystemLegacy from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { File as ExpoFile, Paths } from 'expo-file-system';
import { useRouter } from 'expo-router';

import { Button } from '../../components/ui/Button';
import { HealthConnectSettings } from '../../components/settings/HealthConnectSettings';
import { appAlert } from '../../components/ui/AppDialog';
import { TextInput } from '../../components/ui/TextInput';
import { useColors } from '../../theme/useColors';
import { PALETTES, type PaletteId, type ThemeColors } from '../../theme/palettes';
import { FONT_THEMES, fonts, type FontId } from '../../theme/fonts';
import {
  buildProfileBackup,
  parseProfileBackup,
  restoreProfileBackup,
  type ProfileBackup,
} from '../../lib/profileBackup';
import {
  assertImportFileSize,
  assertImportTextSize,
  getImportErrorMessage,
} from '../../lib/importLimits';
import { useBodyWeightStore } from '../../store/bodyWeightStore';
import { useDailyGoalsStore } from '../../store/dailyGoalsStore';
import { ACTIVE_KCAL_GOAL_LIMITS, STEPS_GOAL_LIMITS } from '../../lib/dailyGoals';
import { useExerciseCatalogStore } from '../../store/exerciseCatalogStore';
import { useFoodDiaryStore } from '../../store/foodDiaryStore';
import { useFoodStore } from '../../store/foodStore';
import { useNutritionGoalsStore } from '../../store/nutritionGoalsStore';
import { useProgramStore } from '../../store/programStore';
import { useSessionStore } from '../../store/sessionStore';
import { useThemeStore } from '../../store/themeStore';
import { useLanguageStore } from '../../store/languageStore';
import { usePerformanceStore } from '../../store/performanceStore';
import { useOnboardingStore } from '../../store/onboardingStore';
import { useAiTrainingOptInStore } from '../../store/aiTrainingOptInStore';
import { localTier, useSubscriptionStore } from '../../store/subscriptionStore';
import { limitForTier } from '../../lib/mealPhotoQuota';
import {
  clearRecords,
  exportRecordsJson,
  getRecords,
} from '../../lib/mealPhotoTrainingLog';
import { aiTrainingT as at } from '../../i18n/aiTrainingFallback';
import { LANGUAGE_OPTIONS, type LanguageId } from '../../i18n/translations';
import { useTranslation } from '../../i18n/useTranslation';
import { requestNotificationPermission } from '../../lib/restTimerNotifications';
import { combineAiProgramPrompt } from '../../lib/aiProgramPrompt';
import type { ActivityLevel, ExperienceLevel } from '../../types/performance';
import { cardShadow, radius, spacing } from '../../theme/tokens';
import { APP_NAME } from '../../config/brand';
import { localDayKey } from '../../lib/dateKeys';
import { useActiveSessionStore } from '../../store/activeSessionStore';


const ACTIVITY_OPTIONS: { id: ActivityLevel; labelKey: string }[] = [
  { id: 'sedentary', labelKey: 'performance.activity.sedentary' },
  { id: 'light', labelKey: 'performance.activity.light' },
  { id: 'moderate', labelKey: 'performance.activity.moderate' },
  { id: 'active', labelKey: 'performance.activity.active' },
];

const EXPERIENCE_OPTIONS: { id: ExperienceLevel; labelKey: string }[] = [
  { id: 'beginner', labelKey: 'performance.experienceBeginner' },
  { id: 'intermediate', labelKey: 'performance.experienceIntermediate' },
  { id: 'advanced', labelKey: 'performance.experienceAdvanced' },
  { id: 'expert', labelKey: 'performance.experienceExpert' },
];

function getAuthorizedExerciseNames() {
  const namesByKey = new Map<string, string>();

  useExerciseCatalogStore.getState().all().forEach((exercise) => {
    const displayName = (exercise.nameFr ?? exercise.name).trim();
    if (!displayName) return;

    namesByKey.set(displayName.toLocaleLowerCase('fr-FR'), displayName);
  });

  return [...namesByKey.values()].sort((a, b) =>
    a.localeCompare(b, 'fr', { sensitivity: 'base' })
  );
}

function buildAiProgramPrompt() {
  const fixedPromptLines = [
    'Génère-moi un programme de musculation au format JSON EXACT ci-dessous, importable dans mon application.',
    '',
    'FORMAT (respecte-le à la lettre, réponds UNIQUEMENT le JSON, sans texte autour) :',
    '{',
    '  "version": 1,',
    '  "programs": [',
    '    {',
    '      "name": "Nom du programme",',
    '      "days": [',
    '        {',
    '          "name": "Nom de la séance (ex: Push, Jour 1)",',
    '          "exercises": [',
    '            {',
    '              "exerciseName": "<nom EXACT de la liste autorisée ci-dessous>",',
    '              "sets": [',
    '                { "reps": 10, "weight": 0, "restSeconds": 90 }',
    '              ],',
    '              "alternativeExerciseNames": ["<nom exact optionnel>"]',
    '            }',
    '          ]',
    '        }',
    '      ]',
    '    }',
    '  ]',
    '}',
    '',
    'RÈGLES :',
    '- "exerciseName" et chaque "alternativeExerciseNames" DOIVENT être un nom EXACT de la liste autorisée ci-dessous (tout nom hors liste est ignoré à l\'import).',
    '- "reps" = répétitions, "weight" = charge en kg (mets 0 si à définir), "restSeconds" = temps de repos en secondes.',
    '- Mets autant d\'objets dans "sets" qu\'il y a de séries.',
    '- "alternativeExerciseNames" est optionnel (exercices de repli si le matériel est occupé).',
    '- N\'invente AUCUN exercice hors de la liste.',
    '',
    'EXERCICES AUTORISÉS :',
  ];
  const exerciseLines = getAuthorizedExerciseNames().map((name) => `- ${name}`);

  return [...fixedPromptLines, ...exerciseLines].join('\n');
}

// Calcul paresseux + mis en cache : construire le prompt parcourt tout le
// catalogue et fait des opérations Intl coûteuses (lentes sur Hermes). On évite
// de le faire au montage de l'écran ; il n'est calculé qu'au 1er appui sur
// « Copier », puis réutilisé depuis le cache.
let cachedAiProgramPrompt: string | null = null;
function getAiProgramPrompt(programDescription: string) {
  if (cachedAiProgramPrompt === null) {
    cachedAiProgramPrompt = buildAiProgramPrompt();
  }
  return combineAiProgramPrompt(cachedAiProgramPrompt, programDescription);
}

function profileSummary(
  data: ProfileBackup['data'],
  t: (key: string, variables?: Record<string, string | number>) => string
) {
  return t('dialog.restoreSummary', {
    programs: data.programs.length,
    sessions: data.sessions.length,
    foods: data.customFoods.length,
    entries: data.foodDiaryEntries.length,
    weights: data.bodyWeightEntries.length,
  });
}

export default function SettingsScreen() {
  const router = useRouter();
  const c = useColors();
  const { language, t } = useTranslation();
  const styles = useMemo(() => makeStyles(c), [c]);
  const programsCount = useProgramStore((s) => s.programs.length);
  const subscriptionTier = localTier(useSubscriptionStore((s) => s.entitlement));
  const sessionsCount = useSessionStore((s) => s.sessions.length);
  const customFoodsCount = useFoodStore((s) => s.customFoods.length);
  const foodDiaryEntriesCount = useFoodDiaryStore((s) => s.entries.length);
  const nutritionGoals = useNutritionGoalsStore((s) => s.goals);
  const bodyWeightEntriesCount = useBodyWeightStore((s) => s.entries.length);
  const paletteId = useThemeStore((s) => s.paletteId);
  const setPalette = useThemeStore((s) => s.setPalette);
  const fontId = useThemeStore((s) => s.fontId);
  const setFont = useThemeStore((s) => s.setFont);
  const setLanguage = useLanguageStore((s) => s.setLanguage);
  const restartOnboarding = useOnboardingStore((s) => s.restart);
  const programDescription = usePerformanceStore((s) => s.programDescription);
  const setProgramDescription = usePerformanceStore((s) => s.setProgramDescription);

  const activityLevel = usePerformanceStore((s) => s.activityLevel);
  const setActivityLevel = usePerformanceStore((s) => s.setActivityLevel);
  const experience = usePerformanceStore((s) => s.experience);
  const setExperience = usePerformanceStore((s) => s.setExperience);
  const weeklySessionGoal = usePerformanceStore((s) => s.weeklySessionGoal);
  const monthlySessionGoal = usePerformanceStore((s) => s.monthlySessionGoal);
  const setWeeklySessionGoal = usePerformanceStore((s) => s.setWeeklySessionGoal);
  const setMonthlySessionGoal = usePerformanceStore((s) => s.setMonthlySessionGoal);
  const stepsGoal = useDailyGoalsStore((s) => s.stepsGoal);
  const activeKcalGoal = useDailyGoalsStore((s) => s.activeKcalGoal);
  const setStepsGoal = useDailyGoalsStore((s) => s.setStepsGoal);
  const setActiveKcalGoal = useDailyGoalsStore((s) => s.setActiveKcalGoal);
  const notificationsEnabled = usePerformanceStore((s) => s.notificationsEnabled);
  const setNotificationsEnabled = usePerformanceStore((s) => s.setNotificationsEnabled);
  const aiTrainingOptIn = useAiTrainingOptInStore((s) => s.aiTrainingOptIn);
  const setAiTrainingOptIn = useAiTrainingOptInStore((s) => s.setAiTrainingOptIn);
  const [trainingExporting, setTrainingExporting] = useState(false);
  const [trainingCount, setTrainingCount] = useState(0);
  const [openAppearanceMenu, setOpenAppearanceMenu] =
    useState<'language' | 'palette' | 'font' | null>(null);
  const [profileImporting, setProfileImporting] = useState(false);
  const [profileExporting, setProfileExporting] = useState(false);
  const [aiPromptCopyFeedback, setAiPromptCopyFeedback] = useState(0);

  const aiPromptCopied = aiPromptCopyFeedback > 0;

  useEffect(() => {
    if (aiPromptCopyFeedback === 0) return;

    const timeout = setTimeout(() => {
      setAiPromptCopyFeedback(0);
    }, 2000);

    return () => clearTimeout(timeout);
  }, [aiPromptCopyFeedback]);

  // Compteur d'enregistrements d'entraînement : affiché uniquement quand
  // l'opt-in est actif (rien n'est écrit ni lu tant qu'il est inactif).
  useEffect(() => {
    if (!aiTrainingOptIn) return;
    let cancelled = false;
    void getRecords().then((records) => {
      if (!cancelled) setTrainingCount(records.length);
    });
    return () => {
      cancelled = true;
    };
  }, [aiTrainingOptIn]);





  const handleProfileExport = async () => {
    try {
      setProfileExporting(true);
      const content = buildProfileBackup();
      const filename = `sport-tracker-profil-${localDayKey(new Date())}.json`;

      if (Platform.OS === 'web') {
        const blob = new Blob([content], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        URL.revokeObjectURL(url);
        appAlert(
          t('dialog.backupReady'),
          t('dialog.backupReadyMessage')
        );
        return;
      }

      const available = await Sharing.isAvailableAsync();
      if (!available) {
        appAlert(t('common.error'), t('dialog.shareUnavailable'));
        return;
      }

      const file = new ExpoFile(Paths.cache, filename);
      if (file.exists) file.delete();
      file.create();
      file.write(content);
      try {
        await Sharing.shareAsync(file.uri, {
          mimeType: 'application/json',
          dialogTitle: `${t('settings.saveProfile')} ${APP_NAME}`,
          UTI: 'public.json',
        });
      } finally {
        if (file.exists) file.delete();
      }
    } catch {
      appAlert(t('common.error'), t('dialog.backupError'));
    } finally {
      setProfileExporting(false);
    }
  };

  const confirmAndRestoreProfile = (backup: ProfileBackup) => {
    appAlert(
      t('dialog.restoreTitle'),
      t('dialog.restoreMessage', {
        programs: programsCount,
        sessions: sessionsCount,
        foods: customFoodsCount,
        entries: foodDiaryEntriesCount,
        goals: nutritionGoals.goalType,
        weights: bodyWeightEntriesCount,
        summary: profileSummary(backup.data, t)
      }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('dialog.restore'),
          style: 'destructive',
          onPress: () => {
            restoreProfileBackup(backup);
            appAlert(t('dialog.restoreSuccess'), profileSummary(backup.data, t));
          },
        },
      ]
    );
  };

  const handleProfileImport = async () => {
    try {
      setProfileImporting(true);
      let content: string | null = null;

      if (Platform.OS === 'web') {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json';
        const file = await new Promise<globalThis.File | null>((resolve) => {
          input.onchange = () => resolve(input.files?.[0] ?? null);
          input.click();
        });
        if (file) {
          assertImportFileSize(file.size);
          content = await file.text();
          assertImportTextSize(content);
        }
      } else {
        const result = await DocumentPicker.getDocumentAsync({
          type: 'application/json',
          copyToCacheDirectory: true,
        });

        if (!result.canceled) {
          const asset = result.assets[0];
          assertImportFileSize(asset.size);
          content = await FileSystemLegacy.readAsStringAsync(asset.uri);
          assertImportTextSize(content);
        }
      }

      if (!content) return;

      const backup = parseProfileBackup(content);
      if (typeof backup === 'string') {
        appAlert(t('dialog.restoreFailed'), backup);
        return;
      }

      confirmAndRestoreProfile(backup);
    } catch (error) {
      appAlert(
        t('common.error'),
        getImportErrorMessage(
          error,
          t('dialog.importReadError')
        )
      );
    } finally {
      setProfileImporting(false);
    }
  };

  const handleCopyAiPrompt = async () => {
    const prompt = getAiProgramPrompt(programDescription);
    try {
      await Clipboard.setStringAsync(prompt);
      setAiPromptCopyFeedback((current) => current + 1);
    } catch {
      try {
        await Share.share({ message: prompt });
      } catch {
        appAlert(t('common.error'), t('dialog.copyError'));
      }
    }
  };

  const handleNotificationsToggle = async () => {
    if (notificationsEnabled) {
      setNotificationsEnabled(false);
      return;
    }
    const granted = await requestNotificationPermission();
    if (!granted) {
      appAlert(
        t('performance.notificationsDeniedTitle'),
        t('performance.notificationsDeniedBody')
      );
      return;
    }
    setNotificationsEnabled(true);
  };

  const handleTrainingExport = async () => {
    try {
      setTrainingExporting(true);
      const content = await exportRecordsJson();
      const filename = `sport-tracker-ai-training-${localDayKey(new Date())}.json`;

      if (Platform.OS === 'web') {
        const blob = new Blob([content], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        URL.revokeObjectURL(url);
        appAlert(
          t('dialog.backupReady'),
          t('dialog.backupReadyMessage')
        );
        return;
      }

      const available = await Sharing.isAvailableAsync();
      if (!available) {
        appAlert(t('common.error'), t('dialog.shareUnavailable'));
        return;
      }

      const file = new ExpoFile(Paths.cache, filename);
      if (file.exists) file.delete();
      file.create();
      file.write(content);
      try {
        await Sharing.shareAsync(file.uri, {
          mimeType: 'application/json',
          dialogTitle: at(t, 'settings.aiTrainingExport'),
          UTI: 'public.json',
        });
      } finally {
        if (file.exists) file.delete();
      }
    } catch {
      appAlert(t('common.error'), t('dialog.backupError'));
    } finally {
      setTrainingExporting(false);
    }
  };

  const handleTrainingClear = () => {
    appAlert(
      at(t, 'dialog.aiTrainingClearTitle'),
      at(t, 'dialog.aiTrainingClearMessage'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: at(t, 'dialog.aiTrainingClearConfirm'),
          style: 'destructive',
          onPress: () => {
            void clearRecords().then(() => setTrainingCount(0));
          },
        },
      ]
    );
  };

  const handleDeleteAll = () => {
    appAlert(
      t('dialog.deleteAllTitle'),
      t('dialog.deleteAllMessage'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('dialog.deleteAllConfirm'),
          style: 'destructive',
          onPress: () => {
            useProgramStore.getState().programs.forEach((p) =>
              useProgramStore.getState().deleteProgram(p.id)
            );
            useSessionStore.getState().sessions.forEach((s) =>
              useSessionStore.getState().deleteSession(s.id)
            );
            // Enregistree sur le telephone, la seance en cours survivrait a « tout
            // supprimer » et reviendrait dans l'historique a la serie suivante.
            useActiveSessionStore.getState().cancelSession();
          },
        },
      ]
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['bottom', 'top']}>
      <ScrollView contentContainerStyle={styles.content}>
        {/* Abonnement : l'offre et sa gestion sont dans le meme ecran
            (nutrition/premium), qui montre l'un ou l'autre selon l'etat. */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('premium.settingsTitle')}</Text>
          <Text style={styles.helpText}>
            {t(subscriptionTier === 'premium' ? 'premium.settingsPremium' : 'premium.settingsFree', {
              count: limitForTier(subscriptionTier),
            })}
          </Text>
          <Button
            title={t(subscriptionTier === 'premium' ? 'premium.manage' : 'premium.settingsCta')}
            variant={subscriptionTier === 'premium' ? 'secondary' : 'primary'}
            onPress={() => router.push('/(tabs)/nutrition/premium' as never)}
            style={styles.actionBtn}
          />
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('settings.appearance')}</Text>
          <Text style={styles.helpText}>
            {t('settings.appearanceHelp')}
          </Text>

          <View style={styles.dropdownGroup}>
            <Text style={styles.dropdownLabel}>{t('settings.language')}</Text>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ expanded: openAppearanceMenu === 'language' }}
              onPress={() =>
                setOpenAppearanceMenu((current) => current === 'language' ? null : 'language')
              }
              activeOpacity={0.75}
              style={styles.dropdownTrigger}>
              <View style={styles.dropdownSelection}>
                <Text style={styles.dropdownValue}>
                  {LANGUAGE_OPTIONS.find((option) => option.id === language)?.nativeLabel}
                </Text>
                <Text style={styles.optionDescription}>{t('settings.languageHelp')}</Text>
              </View>
              <Ionicons
                name={openAppearanceMenu === 'language' ? 'chevron-up' : 'chevron-down'}
                size={20}
                color={c.textSecondary}
              />
            </TouchableOpacity>

            {openAppearanceMenu === 'language' ? (
              <View style={styles.dropdownMenu}>
                {LANGUAGE_OPTIONS.map((option) => {
                  const active = language === option.id;
                  return (
                    <TouchableOpacity
                      key={option.id}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: active }}
                      onPress={() => {
                        setLanguage(option.id as LanguageId);
                        setOpenAppearanceMenu(null);
                      }}
                      activeOpacity={0.72}
                      style={[styles.dropdownOption, active ? styles.dropdownOptionActive : null]}>
                      <View style={styles.optionText}>
                        <Text style={[styles.paletteLabel, active ? styles.paletteLabelActive : null]}>
                          {option.nativeLabel}
                        </Text>
                        <Text style={styles.optionDescription}>{option.label}</Text>
                      </View>
                      {active ? <Ionicons name="checkmark-circle" size={20} color={c.primary} /> : null}
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}
          </View>

          <View style={styles.dropdownGroup}>
            <Text style={styles.dropdownLabel}>{t('settings.palette')}</Text>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ expanded: openAppearanceMenu === 'palette' }}
              onPress={() =>
                setOpenAppearanceMenu((current) => current === 'palette' ? null : 'palette')
              }
              activeOpacity={0.75}
              style={styles.dropdownTrigger}>
              <View style={styles.dropdownSelection}>
                <Text style={styles.dropdownValue}>{t(PALETTES[paletteId].labelKey)}</Text>
                <View style={styles.swatches}>
                  {[
                    PALETTES[paletteId].colors.bg,
                    PALETTES[paletteId].colors.primary,
                    PALETTES[paletteId].colors.secondary,
                  ].map((color, index) => (
                    <View
                      key={`${paletteId}-selected-${index}`}
                      style={[styles.swatch, { backgroundColor: color }]}
                    />
                  ))}
                </View>
              </View>
              <Ionicons
                name={openAppearanceMenu === 'palette' ? 'chevron-up' : 'chevron-down'}
                size={20}
                color={c.textSecondary}
              />
            </TouchableOpacity>

            {openAppearanceMenu === 'palette' ? (
              <View style={styles.dropdownMenu}>
                {(Object.keys(PALETTES) as PaletteId[]).map((id) => {
                  const palette = PALETTES[id];
                  const active = paletteId === id;
                  return (
                    <TouchableOpacity
                      key={id}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: active }}
                      onPress={() => {
                        setPalette(id);
                        setOpenAppearanceMenu(null);
                      }}
                      activeOpacity={0.72}
                      style={[styles.dropdownOption, active ? styles.dropdownOptionActive : null]}>
                      <View style={styles.optionText}>
                        <Text style={[styles.paletteLabel, active ? styles.paletteLabelActive : null]}>
                          {t(palette.labelKey)}
                        </Text>
                        <Text style={styles.optionDescription}>
                          {palette.mode === 'dark' ? t('settings.darkMode') : t('settings.lightMode')}
                        </Text>
                      </View>
                      <View style={styles.swatches}>
                        {[palette.colors.bg, palette.colors.primary, palette.colors.secondary].map(
                          (color, index) => (
                            <View
                              key={`${id}-${index}`}
                              style={[styles.swatch, { backgroundColor: color }]}
                            />
                          )
                        )}
                      </View>
                      {active ? <Ionicons name="checkmark-circle" size={20} color={c.primary} /> : null}
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}
          </View>

          <View style={styles.dropdownGroup}>
            <Text style={styles.dropdownLabel}>{t('settings.font')}</Text>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ expanded: openAppearanceMenu === 'font' }}
              onPress={() =>
                setOpenAppearanceMenu((current) => current === 'font' ? null : 'font')
              }
              activeOpacity={0.75}
              style={styles.dropdownTrigger}>
              <View style={styles.dropdownSelection}>
                <Text
                  style={[
                    styles.dropdownValue,
                    { fontFamily: FONT_THEMES[fontId].tokens.serifBold },
                  ]}>
                  {t(FONT_THEMES[fontId].labelKey)}
                </Text>
                <Text style={styles.optionDescription}>{t(FONT_THEMES[fontId].descriptionKey)}</Text>
              </View>
              <Ionicons
                name={openAppearanceMenu === 'font' ? 'chevron-up' : 'chevron-down'}
                size={20}
                color={c.textSecondary}
              />
            </TouchableOpacity>

            {openAppearanceMenu === 'font' ? (
              <View style={styles.dropdownMenu}>
                {(Object.keys(FONT_THEMES) as FontId[]).map((id) => {
                  const fontTheme = FONT_THEMES[id];
                  const active = fontId === id;
                  return (
                    <TouchableOpacity
                      key={id}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: active }}
                      onPress={() => {
                        setFont(id);
                        setOpenAppearanceMenu(null);
                      }}
                      activeOpacity={0.72}
                      style={[styles.dropdownOption, active ? styles.dropdownOptionActive : null]}>
                      <View style={styles.optionText}>
                        <Text
                          style={[
                            styles.fontPreview,
                            { fontFamily: fontTheme.tokens.serifBold },
                            active ? styles.paletteLabelActive : null,
                          ]}>
                          {t(fontTheme.labelKey)}
                        </Text>
                        <Text
                          style={[
                            styles.optionDescription,
                            { fontFamily: fontTheme.tokens.sans },
                          ]}>
                          {t(fontTheme.descriptionKey)}
                        </Text>
                      </View>
                      {active ? <Ionicons name="checkmark-circle" size={20} color={c.primary} /> : null}
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}
          </View>
        </View>


        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('performance.profileTitle')}</Text>
          <Text style={styles.helpText}>{t('performance.profileHelp')}</Text>

          <Button
            title={t('settings.goToProfile')}
            variant="secondary"
            onPress={() => router.push('/(tabs)/profile' as never)}
            style={styles.actionBtn}
          />

          <Text style={styles.fieldLabel}>{t('performance.activityLevel')}</Text>
          <View style={styles.choiceRow}>
            {ACTIVITY_OPTIONS.map((option) => {
              const active = activityLevel === option.id;
              return (
                <TouchableOpacity
                  key={option.id}
                  style={[styles.choiceChip, active ? styles.choiceChipActive : null]}
                  onPress={() => setActivityLevel(option.id)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}>
                  <Text style={[styles.choiceText, active ? styles.choiceTextActive : null]}>
                    {t(option.labelKey)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={styles.fieldLabel}>{t('performance.experience')}</Text>
          <View style={styles.choiceRow}>
            {EXPERIENCE_OPTIONS.map((option) => {
              const active = experience === option.id;
              return (
                <TouchableOpacity
                  key={option.id}
                  style={[styles.choiceChip, active ? styles.choiceChipActive : null]}
                  onPress={() => setExperience(option.id)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}>
                  <Text style={[styles.choiceText, active ? styles.choiceTextActive : null]}>
                    {t(option.labelKey)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.goalRow}>
            <View style={styles.goalCopy}>
              <Text style={styles.fieldLabel}>{t('performance.weeklyGoal')}</Text>
              <Text style={styles.goalHint}>{t('performance.sessionsUnit')}</Text>
            </View>
            <View style={styles.stepper}>
              <TouchableOpacity
                style={styles.stepButton}
                onPress={() => setWeeklySessionGoal(weeklySessionGoal - 1)}
                accessibilityLabel={t('performance.decreaseGoal')}>
                <Ionicons name="remove" size={18} color={c.textPrimary} />
              </TouchableOpacity>
              <Text style={styles.stepValue}>{weeklySessionGoal}</Text>
              <TouchableOpacity
                style={styles.stepButton}
                onPress={() => setWeeklySessionGoal(weeklySessionGoal + 1)}
                accessibilityLabel={t('performance.increaseGoal')}>
                <Ionicons name="add" size={18} color={c.textPrimary} />
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.goalRow}>
            <View style={styles.goalCopy}>
              <Text style={styles.fieldLabel}>{t('performance.monthlyGoal')}</Text>
              <Text style={styles.goalHint}>{t('performance.sessionsUnit')}</Text>
            </View>
            <View style={styles.stepper}>
              <TouchableOpacity
                style={styles.stepButton}
                onPress={() => setMonthlySessionGoal(monthlySessionGoal - 1)}
                accessibilityLabel={t('performance.decreaseGoal')}>
                <Ionicons name="remove" size={18} color={c.textPrimary} />
              </TouchableOpacity>
              <Text style={styles.stepValue}>{monthlySessionGoal}</Text>
              <TouchableOpacity
                style={styles.stepButton}
                onPress={() => setMonthlySessionGoal(monthlySessionGoal + 1)}
                accessibilityLabel={t('performance.increaseGoal')}>
                <Ionicons name="add" size={18} color={c.textPrimary} />
              </TouchableOpacity>
            </View>
          </View>

          {/* Objectifs du jour (accueil + widget) : pas et depense active.
              L'objectif hebdo de seances au-dessus est le troisieme anneau. */}
          <View style={styles.goalRow} testID="settings-steps-goal">
            <View style={styles.goalCopy}>
              <Text style={styles.fieldLabel}>{t('goals.stepsGoal')}</Text>
              <Text style={styles.goalHint}>{t('goals.stepsUnit')}</Text>
            </View>
            <View style={styles.stepper}>
              <TouchableOpacity
                style={styles.stepButton}
                onPress={() => setStepsGoal(stepsGoal - STEPS_GOAL_LIMITS.step)}
                accessibilityLabel={t('performance.decreaseGoal')}>
                <Ionicons name="remove" size={18} color={c.textPrimary} />
              </TouchableOpacity>
              <Text style={styles.stepValue} testID="settings-steps-goal-value">
                {stepsGoal}
              </Text>
              <TouchableOpacity
                style={styles.stepButton}
                onPress={() => setStepsGoal(stepsGoal + STEPS_GOAL_LIMITS.step)}
                accessibilityLabel={t('performance.increaseGoal')}>
                <Ionicons name="add" size={18} color={c.textPrimary} />
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.goalRow} testID="settings-active-kcal-goal">
            <View style={styles.goalCopy}>
              <Text style={styles.fieldLabel}>{t('goals.activeKcalGoal')}</Text>
              <Text style={styles.goalHint}>{t('goals.activeKcalUnit')}</Text>
            </View>
            <View style={styles.stepper}>
              <TouchableOpacity
                style={styles.stepButton}
                onPress={() => setActiveKcalGoal(activeKcalGoal - ACTIVE_KCAL_GOAL_LIMITS.step)}
                accessibilityLabel={t('performance.decreaseGoal')}>
                <Ionicons name="remove" size={18} color={c.textPrimary} />
              </TouchableOpacity>
              <Text style={styles.stepValue} testID="settings-active-kcal-goal-value">
                {activeKcalGoal}
              </Text>
              <TouchableOpacity
                style={styles.stepButton}
                onPress={() => setActiveKcalGoal(activeKcalGoal + ACTIVE_KCAL_GOAL_LIMITS.step)}
                accessibilityLabel={t('performance.increaseGoal')}>
                <Ionicons name="add" size={18} color={c.textPrimary} />
              </TouchableOpacity>
            </View>
          </View>

          <TouchableOpacity
            style={styles.notificationRow}
            onPress={handleNotificationsToggle}
            accessibilityRole="switch"
            accessibilityState={{ checked: notificationsEnabled }}>
            <View style={styles.notificationCopy}>
              <Text style={styles.fieldLabel}>{t('performance.notifications')}</Text>
              <Text style={styles.goalHint}>{t('performance.notificationsHelp')}</Text>
            </View>
            <View style={[styles.switchTrack, notificationsEnabled ? styles.switchTrackActive : null]}>
              <View style={[styles.switchThumb, notificationsEnabled ? styles.switchThumbActive : null]} />
            </View>
          </TouchableOpacity>
        </View>

        {/* Health Connect : statut, connexion, arriere-plan (widget), reinitialisation. */}
        <HealthConnectSettings />

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('settings.aiProgram')}</Text>
          <Text style={styles.helpText}>
            {t('settings.aiProgramHelp')}
          </Text>

          <TextInput
            label={t('settings.programDescription')}
            value={programDescription}
            onChangeText={setProgramDescription}
            placeholder={t('settings.programDescriptionPlaceholder')}
            multiline
            numberOfLines={6}
            textAlignVertical="top"
            maxLength={4000}
            style={styles.descriptionInput}
          />
          <Text style={styles.counterText}>{programDescription.length} / 4000</Text>

          <Button
            title={aiPromptCopied ? t('settings.copied') : t('settings.copyPrompt')}
            variant="secondary"
            onPress={handleCopyAiPrompt}
            style={styles.actionBtn}
          />

        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{at(t, 'settings.dataPrivacy')}</Text>

          <TouchableOpacity
            style={styles.notificationRow}
            onPress={() => setAiTrainingOptIn(!aiTrainingOptIn)}
            accessibilityRole="switch"
            accessibilityState={{ checked: aiTrainingOptIn }}>
            <View style={styles.notificationCopy}>
              <Text style={styles.fieldLabel}>{at(t, 'settings.aiTrainingToggle')}</Text>
              <Text style={styles.goalHint}>{at(t, 'settings.aiTrainingHelp')}</Text>
            </View>
            <View style={[styles.switchTrack, aiTrainingOptIn ? styles.switchTrackActive : null]}>
              <View style={[styles.switchThumb, aiTrainingOptIn ? styles.switchThumbActive : null]} />
            </View>
          </TouchableOpacity>

          {aiTrainingOptIn ? (
            <>
              <Text style={styles.helpText}>
                {at(t, 'settings.aiTrainingCount', { count: trainingCount })}
              </Text>

              <Button
                title={at(t, 'settings.aiTrainingExport')}
                variant="secondary"
                onPress={handleTrainingExport}
                loading={trainingExporting}
                style={styles.actionBtn}
              />

              <Button
                title={at(t, 'settings.aiTrainingClear')}
                variant="danger"
                onPress={handleTrainingClear}
                disabled={trainingCount === 0}
                style={styles.actionBtn}
              />
            </>
          ) : null}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('settings.importFormat')}</Text>
          <Text style={styles.helpText}>
            {t('settings.importFormatHelp')}
          </Text>
          <View style={styles.codeBlock}>
            <Text style={styles.code}>
              {JSON.stringify(
                {
                  version: 1,
                  programs: [
                    {
                      name: 'PPL',
                      days: [
                        {
                          name: 'Push',
                          exercises: [
                            {
                              exerciseId: 'offline-001',
                              exerciseName: 'Barbell Bench Press',
                              sets: [{ reps: 10, weight: 60, restSeconds: 90 }],
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
                null,
                2
              )}
            </Text>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('settings.advanced')}</Text>
          <Text style={styles.helpText}>
            {t('settings.advancedDescription')}
          </Text>

          <Button
            title={t('settings.saveProfile')}
            onPress={handleProfileExport}
            loading={profileExporting}
            style={styles.actionBtn}
          />

          <Button
            title={t('settings.restoreProfile')}
            variant="secondary"
            onPress={handleProfileImport}
            loading={profileImporting}
            style={styles.actionBtn}
          />

          <Button
            title={`${t('dialog.deleteAllConfirm')} (${t('settings.deleteAllCounts', { programs: programsCount, sessions: sessionsCount })})`}
            variant="danger"
            onPress={handleDeleteAll}
            disabled={programsCount === 0 && sessionsCount === 0}
            style={styles.actionBtn}
          />
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('settings.personalisation')}</Text>
          <Text style={styles.aboutSubtext}>{t('settings.redoOnboarding')}</Text>
          <Button title={t("settings.redoOnboarding")} variant="secondary" onPress={() => { restartOnboarding(); router.replace("/onboarding" as never); }} />
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('settings.about')}</Text>
          <Text style={styles.aboutText}>{APP_NAME} v{Constants.expoConfig?.version ?? '?'}</Text>
          <Text style={styles.aboutSubtext}>
            {t('settings.aboutSubtitle')}
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (c: ThemeColors) => StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  content: { padding: spacing.md, gap: spacing.xl, paddingBottom: 40 },
  section: { gap: 12 },
  sectionTitle: {
    fontSize: 13,
    fontFamily: fonts.sansBold,
    color: c.textPrimary,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
    paddingBottom: spacing.xs,
  },
  actionBtn: { marginTop: 4 },
  helpText: { fontSize: 13, fontFamily: fonts.sans, color: c.textSecondary, lineHeight: 18 },
  fieldLabel: { fontSize: 13, fontFamily: fonts.sansSemi, color: c.textPrimary },
  choiceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choiceChip: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  choiceChipActive: { borderColor: c.primary, backgroundColor: c.accentSoft },
  choiceText: { fontSize: 12, fontFamily: fonts.sansSemi, color: c.textSecondary },
  choiceTextActive: { color: c.primary },
  goalRow: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: c.surface,
    ...cardShadow(c),
  },
  goalCopy: { flex: 1, gap: 2 },
  goalHint: { fontSize: 11, lineHeight: 15, fontFamily: fonts.sans, color: c.textMuted },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepButton: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surfaceAlt,
  },
  stepValue: { minWidth: 24, textAlign: 'center', fontSize: 17, fontFamily: fonts.sansBold, color: c.textPrimary },
  notificationRow: {
    minHeight: 70,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: c.surface,
    ...cardShadow(c),
  },
  notificationCopy: { flex: 1, gap: 3 },
  switchTrack: {
    width: 48,
    height: 28,
    padding: 3,
    borderRadius: radius.md,
    justifyContent: 'center',
    backgroundColor: c.border,
  },
  switchTrackActive: { backgroundColor: c.primary },
  switchThumb: { width: 22, height: 22, borderRadius: radius.sm, backgroundColor: c.surface },
  switchThumbActive: { alignSelf: 'flex-end' },
  descriptionInput: { minHeight: 132, paddingTop: 12 },
  counterText: { marginTop: -8, textAlign: 'right', fontSize: 10, fontFamily: fonts.sans, color: c.textMuted },
  dropdownGroup: { gap: 7 },
  dropdownLabel: {
    fontFamily: fonts.sansSemi,
    fontSize: 13,
    color: c.textSecondary,
  },
  dropdownTrigger: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  dropdownSelection: { flex: 1, gap: 5 },
  dropdownValue: { fontFamily: fonts.sansBold, fontSize: 16, color: c.textPrimary },
  dropdownMenu: {
    overflow: 'hidden',
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  dropdownOption: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  dropdownOptionActive: { backgroundColor: c.accentSoft },
  optionText: { flex: 1, gap: 2 },
  optionDescription: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: c.textSecondary,
  },
  paletteLabel: { fontFamily: fonts.sansSemi, fontSize: 15, color: c.textPrimary },
  paletteLabelActive: { color: c.primary },
  fontPreview: { fontSize: 18, color: c.textPrimary },
  swatches: { flexDirection: 'row', gap: 7 },
  swatch: { width: 20, height: 20, borderRadius: radius.sm, borderWidth: 1, borderColor: c.border },
  codeBlock: {
    backgroundColor: c.surfaceAlt,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  code: { fontSize: 11, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', color: c.textPrimary },
  aboutText: { fontSize: 15, fontFamily: fonts.sansSemi, color: c.textPrimary },
  aboutSubtext: { fontSize: 13, color: c.textSecondary },
});
