import {
  paginatedUsersSchema,
  roleListSchema,
  roleNameListSchema,
  userDtoSchema,
  type CreateUserRequest,
  type ListUsersQuery,
  type PaginatedUsers,
  type RoleDto,
  type UpdateUserRequest,
  type UserDto,
} from '@botream/shared';
import { httpClient } from './httpClient';

export const userService = {
  async list(query: ListUsersQuery): Promise<PaginatedUsers> {
    const { data } = await httpClient.get<unknown>('/users', { params: query });
    return paginatedUsersSchema.parse(data);
  },

  async create(request: CreateUserRequest): Promise<UserDto> {
    const { data } = await httpClient.post<unknown>('/users', request);
    return userDtoSchema.parse(data);
  },

  async update(id: number, request: UpdateUserRequest): Promise<UserDto> {
    const { data } = await httpClient.put<unknown>(`/users/${id}`, request);
    return userDtoSchema.parse(data);
  },

  async deactivate(id: number): Promise<void> {
    await httpClient.delete(`/users/${id}`);
  },

  async listRoles(): Promise<RoleDto[]> {
    const { data } = await httpClient.get<unknown>('/roles');
    return roleListSchema.parse(data);
  },

  /** The names of all roles, for any signed-in user (the human task assignee picker). */
  async listRoleNames(): Promise<string[]> {
    const { data } = await httpClient.get<unknown>('/roles/names');
    return roleNameListSchema.parse(data);
  },
};
