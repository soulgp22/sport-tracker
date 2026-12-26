import { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from '../../../i18n/useTranslation';

import { FoodForm, type FoodFormValues } from '../../../components/foods/FoodForm';
import { useColors } from '../../../theme/useColors';
import type { ThemeColors } from '../../../theme/palettes';
import { fonts } from '../../../theme/fonts';
import { spacing } from '../../../theme/tokens';
import { normalizeRouteParam } from '../../../lib/routeParamNormalizer';

import {
  listFoodCategories,
  listFoods,
  normalizeFoodName,
  useFoodStore,
} from '../../../store/foodStore';
import type { Food } from '../../../types';

function buildUniqueFoodId(name: string, foods: Food[]) {
  const base = normalizeFoodName(name).replace(/\s+/g, '_') || 'aliment';
  const existingIds = new Set(foods.map((food) => food.id));
  let candidate = base;
  let suffix = 2;

  while (existingIds.has(candidate)) {
    candidate = `${base}_${suffix}`;
    suffix += 1;
  }

  return candidate;
}

export default function NewFoodScreen() {
  const c = useColors();
  const { t } = useTranslation();
  const styles = useMemo(() => makeStyles(c), [c]);
  const router = useRouter();
  const { name: rawName } = useLocalSearchParams<{ name?: string }>();
  const prefilledName = normalizeRouteParam(rawName);
  const addCustomFood = useFoodStore((s) => s.addCustomFood);
  const customFoods = useFoodStore((s) => s.customFoods);

  const allFoods = useMemo(() => listFoods(customFoods), [customFoods]);
  const categories = useMemo(() => listFoodCategories(customFoods), [customFoods]);

  const handleSubmit = (values: FoodFormValues) => {
    const food: Food = {
      id: buildUniqueFoodId(values.name, allFoods),
      ...values,
      isCustom: true,
    };

    addCustomFood(food);
    router.replace({
      pathname: '/(tabs)/foods/[id]' as never,
      params: { id: food.id },
    });
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}>
          <Ionicons name="arrow-back" size={24} color={c.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.heading}>{t('foods.newFood')}</Text>
        <View style={{ width: 24 }} />
      </View>

      <FoodForm
        categories={categories}
        initialName={prefilledName}
        submitLabel={t('foods.createFood')}
        onSubmit={handleSubmit}
      />
    </SafeAreaView>
  );
}

const makeStyles = (c: ThemeColors) => StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  heading: { fontSize: 18, fontFamily: fonts.sansBold, color: c.textPrimary },
});
