import {
  businessUnitDtoSchema,
  businessUnitListSchema,
  performanceReportSchema,
  type BusinessUnitDto,
  type PerformanceQuery,
  type PerformanceReport,
  type SaveBusinessUnitRequest,
} from '@botream/shared';
import { httpClient } from './httpClient';

export const performanceService = {
  async businessUnits(includeInactive = false): Promise<BusinessUnitDto[]> {
    const { data } = await httpClient.get<unknown>('/business-units', { params: includeInactive ? { includeInactive: 'true' } : {} });
    return businessUnitListSchema.parse(data);
  },
  async createBusinessUnit(request: SaveBusinessUnitRequest): Promise<BusinessUnitDto> {
    const { data } = await httpClient.post<unknown>('/business-units', request);
    return businessUnitDtoSchema.parse(data);
  },
  async updateBusinessUnit(id: number, request: Partial<SaveBusinessUnitRequest>): Promise<BusinessUnitDto> {
    const { data } = await httpClient.put<unknown>(`/business-units/${id}`, request);
    return businessUnitDtoSchema.parse(data);
  },
  async removeBusinessUnit(id: number): Promise<void> {
    await httpClient.delete(`/business-units/${id}`);
  },
  async report(query: PerformanceQuery): Promise<PerformanceReport> {
    const { data } = await httpClient.get<unknown>('/performance', { params: query });
    return performanceReportSchema.parse(data);
  },
  /** The report as an Excel file (bytes), for the browser to save. */
  async exportWorkbook(query: PerformanceQuery): Promise<Blob> {
    const { data } = await httpClient.get<Blob>('/performance/export', { params: query, responseType: 'blob', timeout: 5 * 60 * 1000 });
    return data;
  },
};
