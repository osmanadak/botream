import {
  licenseCheckResultSchema,
  licenseInfoDtoSchema,
  licenseStatusDtoSchema,
  licenseUploadResultSchema,
  type LicenseCheckResult,
  type LicenseInfoDto,
  type LicenseStatusDto,
  type LicenseUploadResult,
} from '@task1/shared';
import { httpClient } from './httpClient';

/** The Botream license: status for everyone, details and upload for members of the Admin role. */
export const licenseService = {
  async status(): Promise<LicenseStatusDto> {
    const { data } = await httpClient.get<unknown>('/license/status');
    return licenseStatusDtoSchema.parse(data);
  },
  async info(): Promise<LicenseInfoDto> {
    const { data } = await httpClient.get<unknown>('/license');
    return licenseInfoDtoSchema.parse(data);
  },
  /** Verifies the text of a .lic file without installing it. */
  async check(content: string): Promise<LicenseCheckResult> {
    const { data } = await httpClient.post<unknown>('/license/check', { content });
    return licenseCheckResultSchema.parse(data);
  },
  async upload(content: string): Promise<LicenseUploadResult> {
    const { data } = await httpClient.post<unknown>('/license', { content });
    return licenseUploadResultSchema.parse(data);
  },
};
