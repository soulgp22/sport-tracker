import { useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { useTranslation } from '../../i18n/useTranslation';
import { useColors } from '../../theme/useColors';
import type { ThemeColors } from '../../theme/palettes';
import { fonts } from '../../theme/fonts';
import { cardShadow, radius, spacing } from '../../theme/tokens';

import { foodUnitLabel } from '../../constants/foodUnits';
import { MEAL_ORDER, mealTypeLabel } from '../../constants/meals';
import { parseDecimalInput } from '../../lib/parseNumberInput';
import type { FoodEntry, MealType } from '../../types';
import { TextInput } from '../ui/TextInput';
import { appAlert } from '../ui/AppDialog';

interface FoodEntryRowProps {
  entry: FoodEntry;
  onDeleteEntry: (entry: FoodEntry) => void;
  onMoveEntry: (entry: FoodEntry, mealType: MealType) => void;
  onUpdateQuantity: (entry: FoodEntry, quantity: number) => void;
  drag: () => void;
  isActive: boolean;
  /** Groupes proposés dans le menu "Déplacer vers" (défaut : les 4 classiques). */
  availableMealTypes?: MealType[];
}

function formatNumber(value: number) {
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(1).replace('.', ',');
}

export function FoodEntryRow({
  entry,
  onDeleteEntry,
  onMoveEntry,
  onUpdateQuantity,
  drag,
  isActive,
  availableMealTypes = MEAL_ORDER,
}: FoodEntryRowProps) {
  const { t } = useTranslation();
  const c = useColors();
  const styles = useMemo(() => makeStyles(c), [c]);
  const [isEditing, setIsEditing] = useState(false);
  const [quantityText, setQuantityText] = useState('');
  const [quantityError, setQuantityError] = useState('');

  const startEdit = () => {
    setIsEditing(true);
    setQuantityText(formatNumber(entry.quantity));
    setQuantityError('');
  };

  const cancelEdit = () => {
    setIsEditing(false);
    setQuantityText('');
    setQuantityError('');
  };

  const saveEdit = () => {
    const quantity = parseDecimalInput(quantityText);
    if (quantity === null || quantity <= 0) {
      setQuantityError(t('nutrition.diary.quantityError'));
      return;
    }

    onUpdateQuantity(entry, quantity);
    cancelEdit();
  };

  const openMoveMenu = () => {
    appAlert(
      t('dialog.moveTo'),
      undefined,
      [
        ...availableMealTypes.filter((mealType) => mealType !== entry.mealType).map((mealType) => ({
          text: mealTypeLabel(mealType, t),
          onPress: () => onMoveEntry(entry, mealType),
        })),
        { text: t('common.cancel'), style: 'cancel' as const },
      ]
    );
  };

  if (isEditing) {
    return (
      <TouchableOpacity
        style={[styles.row, isActive && styles.activeRow]}
        onLongPress={drag}
        activeOpacity={1}
        accessibilityRole="button">
        <View style={styles.editBody}>
          <Text style={styles.foodName} numberOfLines={1}>
            {entry.foodName}
          </Text>
          <View style={styles.editControls}>
            <View style={styles.quantityField}>
              <TextInput
                value={quantityText}
                onChangeText={(value) => {
                  setQuantityText(value);
                  setQuantityError('');
                }}
                error={quantityError}
                keyboardType="decimal-pad"
                accessibilityLabel={t('nutrition.diary.quantityA11y', { name: entry.foodName })}
                placeholder="0"
                style={styles.quantityInput}
              />
            </View>
            <Text style={styles.unitLabel}>{foodUnitLabel(entry.unit, t)}</Text>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={cancelEdit}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel={t('common.cancel')}>
              <Ionicons name="close" size={24} color={c.textSecondary} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={saveEdit}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel={t('common.save')}>
              <Ionicons name="checkmark" size={18} color={c.primary} />
            </TouchableOpacity>
          </View>
        </View>
      </TouchableOpacity>
    );
  }

  return (
    <TouchableOpacity
      style={[styles.row, isActive && styles.activeRow]}
      onPress={startEdit}
      onLongPress={drag}
      activeOpacity={0.75}>
      <View style={styles.body}>
        <Text style={styles.foodName} numberOfLines={1}>
          {entry.foodName}
        </Text>
        <Text style={styles.meta}>
          {formatNumber(entry.quantity)} {foodUnitLabel(entry.unit, t)} · {entry.calculatedNutrition.calories} kcal
        </Text>
        <Text style={styles.macros}>
          {t('nutrition.macroLine', {
            protein: `${formatNumber(entry.calculatedNutrition.protein)} g`,
            carbs: `${formatNumber(entry.calculatedNutrition.carbs)} g`,
            fat: `${formatNumber(entry.calculatedNutrition.fat)} g`,
          })}
        </Text>
      </View>

      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.textAction}
          onPress={startEdit}
          activeOpacity={0.75}
          accessibilityRole="button">
          <Text style={styles.textActionLabel}>{t('common.edit')}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.moveButton}
          onPress={openMoveMenu}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel={t('dialog.moveTo')}>
          <Ionicons name="swap-horizontal-outline" size={18} color={c.primary} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.deleteButton}
          onPress={() => onDeleteEntry(entry)}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel={t('common.deleteNamed', { name: entry.foodName })}>
          <Ionicons name="trash-outline" size={20} color={c.danger} />
        </TouchableOpacity>
      </View>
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
    gap: spacing.sm,
    ...cardShadow(c),
  },
  activeRow: {
    borderColor: c.primary,
    backgroundColor: c.surfaceAlt,
    elevation: 4,
    shadowColor: c.overlay,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 10,
  },
  body: { flex: 1, gap: 3 },
  foodName: { fontSize: 16, fontFamily: fonts.sansBold, color: c.textPrimary },
  meta: { fontSize: 13, color: c.textSecondary },
  macros: { fontSize: 13, color: c.primary, fontFamily: fonts.sansBold },
  actions: { alignItems: 'flex-end', gap: 8 },
  textAction: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.primary,
  },
  textActionLabel: { fontSize: 12, fontFamily: fonts.sansHeavy, color: c.primary },
  deleteButton: {
    width: 32,
    height: 32,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moveButton: {
    width: 32,
    height: 32,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surfaceAlt,
  },
  editBody: { flex: 1, gap: 8 },
  editControls: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  quantityField: { width: 96 },
  quantityInput: { minHeight: 40, paddingVertical: 8 },
  unitLabel: { paddingTop: 11, fontSize: 14, fontFamily: fonts.sansBold, color: c.textSecondary },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.border,
  },
});
