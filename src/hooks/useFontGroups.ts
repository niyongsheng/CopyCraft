import { useMemo } from 'react';
import { FONT_GROUP_KEYS, FONT_LABEL_KEYS, type I18nKey } from '../i18n';
import { useT } from '../i18n/useT';
import { useCustomFonts } from '../lib/customFonts';
import { FONTS } from '../lib/fonts';

export interface FontGroup {
  label: string;
  options: { value: string; label: string }[];
}

const BUILTIN_GROUPS: { label: I18nKey; options: { value: string; label: I18nKey }[] }[] = [
  {
    label: FONT_GROUP_KEYS['中文'],
    options: FONTS.filter((font) => font.group === '中文').map((font) => ({
      value: font.id,
      label: FONT_LABEL_KEYS[font.id],
    })),
  },
  {
    label: FONT_GROUP_KEYS['英文'],
    options: FONTS.filter((font) => font.group === '英文').map((font) => ({
      value: font.id,
      label: FONT_LABEL_KEYS[font.id],
    })),
  },
];

/**
 * 字体下拉框的分组：内置「中文」「英文」+ 可选的自定义字体分组。
 * 没有任何可用自定义字体时不追加该分组。所有字体下拉框都应走这里。
 */
export function useFontGroups(): FontGroup[] {
  const t = useT();
  const { fonts } = useCustomFonts();
  return useMemo(() => {
    const groups: FontGroup[] = [];
    // 自定义字体排在最上面，方便第一时间找到自己导入的字体。
    const custom = fonts.filter((font) => font.status === 'ready');
    if (custom.length > 0) {
      groups.push({
        label: t('fontGroup.custom'),
        options: custom.map((font) => ({ value: font.id, label: font.name })),
      });
    }
    BUILTIN_GROUPS.forEach((group) => {
      groups.push({
        label: t(group.label),
        options: group.options.map((option) => ({
          value: option.value,
          label: t(option.label),
        })),
      });
    });
    return groups;
  }, [t, fonts]);
}
