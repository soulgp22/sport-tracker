import { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FoodForm, type FoodFormValues } from '../../../../components/foods/FoodForm';
import { EmptyState } from '../../../../components/ui/EmptyState';
import { useColors } from '../../../../theme/useColors';
import { fonts } from '../../../../theme/fonts';
import type { ThemeColors } from '../../../../theme/palettes';
import { findFoodById, listFoodCategories, useFoodStore } from '../../../../store/foodStore';
import { useTranslation } from '../../../../i18n/useTranslation';

export default function EditFoodScreen() {
  const c = useColors();
  const { t } = useTranslation();
  const styles = useMemo(() => makeStyles(c), [c]);
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const updateCustomFood = useFoodStore((s) => s.updateCustomFood);
  const customFoods = useFoodStore((s) => s.customFoods);

  const food = useMemo(() => findFoodById(id, customFoods), [customFoods, id]);
  const categories = useMemo(() => listFoodCategories(customFoods), [customFoods]);

  const handleSubmit = (values: FoodFormValues) => {
    updateCustomFood(id, values);
    router.replace({
      pathname: '/(tabs)/foods/[id]' as never,
      params: { id },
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
        <Text style={styles.heading} numberOfLines={1}>
          {t('foods.editFood')}
        </Text>
        <View style={{ width: 24 }} />
      </View>

      {!food ? (
        <EmptyState icon="alert-circle-outline" title={t('foods.notFound')} />
      ) : !food.isCustom ? (
        <EmptyState
          icon="lock-closed-outline"
          title={t('foods.notEditable')}
          subtitle={t('foods.notEditableHelp')}
        />
      ) : (
        <FoodForm
          initialFood={food}
          categories={categories}
          submitLabel={t('common.save')}
          onSubmit={handleSubmit}
        />
      )}
    </SafeAreaView>
  );
}

const makeStyles = (c: ThemeColors) => StyleSheet.create({
  safe: { flex: 1, backgroundColor: c.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  heading: { flex: 1, fontSize: 18, fontFamily: fonts.sansBold, color: c.textPrimary },
});
