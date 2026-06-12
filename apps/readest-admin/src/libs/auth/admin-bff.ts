import type { NextResponse } from 'next/server';
import type { SungrowJwtResponse } from './sungrow-bff';

/**
 * 登录准入门 — 冒烟测试阶段(产品要求 2026-06)已放开:任何通过 iSungrow SSO 的用户
 * 都可进入管理端,不再校验 `admin_users` 本地名单。
 *
 * 原逻辑:`getUserPermissionsByUserNo(identity.userNo)` 查名单,不在则清 SSO cookie +
 * 返回 403 `unauthorized_admin`(导致非名单用户登录后被踢回 /auth、出现登录循环)。
 * 名单表(`admin_users`)与查询函数都保留,后期恢复准入时把这里换回名单校验即可。
 * 配合 `resolveUserFromRequest` 对非名单 SSO 用户的兜底身份,登录链路全程放行。
 */
export async function rejectIfNotAdminUser(
  _identity: SungrowJwtResponse,
): Promise<NextResponse | null> {
  return null;
}
