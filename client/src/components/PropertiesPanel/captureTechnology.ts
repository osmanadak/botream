import type { DesktopTechnology, WebTechnology } from '@botream/shared';
import { t } from '@/i18n';

/** The web technologies, as the Capture button's choice of capture --dompath offers them. */
export const WEB_TECHNOLOGY_OPTIONS: readonly { value: WebTechnology; label: string; short: string; description: string }[] = [
  { value: 'auto', label: t('Auto'), short: t('Auto'), description: t("Page elements as HTML; the browser's own dialogs and windows (file chooser, alerts) with UI Automation") },
  { value: 'html', label: 'HTML', short: 'HTML', description: t('Elements of the page, through the Botream extension') },
  { value: 'uia', label: 'UI Automation', short: 'UIA', description: t("The browser's own windows and dialogs, and parts the page cannot reach") },
];

export function webTechnologyLabel(technology: WebTechnology): string {
  return WEB_TECHNOLOGY_OPTIONS.find((option) => option.value === technology)?.label ?? technology;
}

/** A capture command's --technology (auto when missing or unknown). */
export function webTechnologyOf(value: string | undefined): WebTechnology {
  const technology = value?.trim().toLowerCase();
  return technology === 'html' || technology === 'uia' ? technology : 'auto';
}

/** The desktop UI technologies, as the Capture button's choice offers them. */
export const DESKTOP_TECHNOLOGY_OPTIONS: readonly { value: DesktopTechnology; label: string; description: string }[] = [
  { value: 'auto', label: t('Auto'), description: t('UI Automation 3, and UI Automation 2 where it shows more of the element') },
  { value: 'uia3', label: 'UI Automation 3', description: t('Modern applications: WPF, UWP, Windows 10/11 apps, most Win32 applications') },
  { value: 'uia2', label: 'UI Automation 2', description: t('Older Win32 and WinForms applications whose elements UI Automation 3 does not show well') },
];

export function technologyLabel(technology: DesktopTechnology): string {
  return DESKTOP_TECHNOLOGY_OPTIONS.find((option) => option.value === technology)?.label ?? technology;
}

/** A command's --technology (auto when missing or unknown). */
export function technologyOf(value: string | undefined): DesktopTechnology {
  const technology = value?.trim().toLowerCase();
  return technology === 'uia3' || technology === 'uia2' ? technology : 'auto';
}

/**
 * What --technology becomes after a capture: the tree the element came from when Auto took it from
 * UI Automation 2 (its XPath only works there), otherwise the choice; undefined for auto.
 */
export function capturedTechnology(chosen: DesktopTechnology, actual: 'uia3' | 'uia2' | null | undefined): DesktopTechnology | undefined {
  const technology = chosen === 'auto' && actual === 'uia2' ? 'uia2' : chosen;
  return technology === 'auto' ? undefined : technology;
}
