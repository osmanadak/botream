import { Select } from 'antd';
import { TranslationOutlined } from '@ant-design/icons';
import { getLanguage, LANGUAGES, setLanguage, t, type Language } from '@/i18n';

/** Language picker for pages shown before sign-in (the user menu has its own). */
export function LanguageSelect() {
  return (
    <Select<Language>
      size="small"
      variant="borderless"
      value={getLanguage()}
      options={LANGUAGES.map((language) => ({ value: language.value, label: language.label }))}
      onChange={setLanguage}
      suffixIcon={<TranslationOutlined />}
      aria-label={t('Language')}
      popupMatchSelectWidth={false}
    />
  );
}
