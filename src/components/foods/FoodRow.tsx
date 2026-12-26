import { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { useColors } from '../../theme/useColors';
import { foodUnitLabel } from '../../constants/foodUnits';
import { useTranslation } from '../../i18n/useTranslation';
import type { ThemeColors } from '../../theme/palettes';
import { fonts } from '../../theme/fonts';
import { cardShadow, radius, spacing } from '../../theme/tokens';

import type { Food } from '../../types';

interface FoodRowProps {
  food: Food;
  onPress: () => void;
}

function formatNumber(value: number) {
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(1).replace('.', ',');
}

export function FoodRow({ food, onPress }: FoodRowProps) {
  const c = useColors();
  const { t } = useTranslation();
  const styles = useMemo(() => makeStyles(c), [c]);
  const nutrition = food.nutritionPer100g;

  return (
    <TouchableOpacity style={styles.row} onPress={onPress} activeOpacity={0.75}>
      <View style={styles.body}>
        <View style={styles.titleRow}>
          <Text style={styles.name} numberOfLines={1}>
            {food.name}
          </Text>
          {food.isCustom ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{food.sourceUrl ? t('foods.badge.community') : t('foods.badge.custom')}</Text>
            </View>
          ) : null}
        </View>

        <Text style={styles.meta} numberOfLines={1}>
          {food.category} · {foodUnitLabel(food.unit, t)}
        </Text>

        <Text style={styles.preview} numberOfLines={1}>
          {Math.round(nutrition.calories)} kcal ·{' '}
          {t('nutrition.macroLine', {
            protein: formatNumber(nutrition.protein),
            carbs: formatNumber(nutrition.carbs),
            fat: formatNumber(nutrition.fat),
          })}
        </Text>
      </View>

      <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
    </TouchableOpacity>
  );
}

const makeStyles = (c: ThemeColors) => StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: c.surface,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginHorizontal: spacing.md,
    marginVertical: 5,
    gap: spacing.sm,
    ...cardShadow(c),
  },
  body: { flex: 1, gap: 3 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flex: 1, fontSize: 16, fontFamily: fonts.sansBold, color: c.textPrimary },
  meta: { fontSize: 13, color: c.textSecondary },
  preview: { fontSize: 13, color: c.primary, fontFamily: fonts.sansSemi },
  badge: {
    backgroundColor: c.secondary,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.xs,
    paddingVertical: 3,
  },
  badgeText: { fontSize: 11, fontFamily: fonts.sansBold, color: c.primaryText },
});
