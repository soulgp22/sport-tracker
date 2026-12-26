import { useMemo } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { useTranslation } from '../../i18n/useTranslation';
import { fonts } from '../../theme/fonts';
import type { ThemeColors } from '../../theme/palettes';
import { spacing } from '../../theme/tokens';
import { useColors } from '../../theme/useColors';

interface SearchStatusProps {
  loading: boolean;
  offline: boolean;
  onRetry: () => void;
}

/**
 * Etat de la recherche en ligne, affiche A COTE des resultats locaux.
 *
 * Avant, le sablier puis l'ecran d'erreur prenaient toute la place : hors
 * ligne, un aliment pourtant present dans le telephone devenait introuvable.
 * La hauteur est fixe pour que la liste ne saute pas a chaque frappe.
 */
export function SearchStatus({ loading, offline, onRetry }: SearchStatusProps) {
  const c = useColors();
  const { t } = useTranslation();
  const styles = useMemo(() => makeStyles(c), [c]);

  return (
    <View style={styles.row} accessibilityLiveRegion="polite">
      {loading ? (
        <>
          <ActivityIndicator size="small" color={c.primary} />
          <Text style={styles.text}>{t('search.loading')}</Text>
        </>
      ) : offline ? (
        <>
          <Ionicons name="cloud-offline-outline" size={16} color={c.textMuted} />
          <Text style={styles.text} numberOfLines={1}>
            {t('search.offline')}
          </Text>
          <TouchableOpacity
            onPress={onRetry}
            hitSlop={12}
            activeOpacity={0.7}
            accessibilityRole="button">
            <Text style={styles.retry}>{t('search.retry')}</Text>
          </TouchableOpacity>
        </>
      ) : null}
    </View>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      height: 32,
      paddingHorizontal: spacing.md,
    },
    text: { flexShrink: 1, fontSize: 13, fontFamily: fonts.sans, color: c.textSecondary },
    retry: { fontSize: 13, fontFamily: fonts.sansBold, color: c.primary },
  });
