/**
- [INPUT]: 依赖实现计划 ID 与审批事件输入
- [OUTPUT]: 对外提供审批门禁状态机与可执行性判断
- [POS]: core 模块的强制门禁节点，阻断未审批计划进入编码执行
- [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
*/

import { ERROR_CODES } from './constants.mjs';

export class ApprovalGate {
  constructor() {
    this.statusByPlan = new Map();
  }

  request(planId) {
    const state = this.statusByPlan.get(planId);
    if (state?.status === 'PENDING') {
      return { ok: true, idempotent: true, status: 'PENDING' };
    }

    if (!state) {
      this.statusByPlan.set(planId, {
        status: 'PENDING',
        updated_at: new Date().toISOString(),
      });
      return { ok: true, idempotent: false, status: 'PENDING' };
    }

    return { ok: true, idempotent: false, status: state.status };
  }

  approve(planId, reviewer = 'system') {
    const state = this.statusByPlan.get(planId);

    if (!state) {
      return { ok: false, error_code: ERROR_CODES.PLAN_NOT_FOUND };
    }

    if (state.status === 'APPROVED') {
      return { ok: true, idempotent: true, status: 'APPROVED' };
    }

    if (state.status === 'REJECTED') {
      return { ok: false, error_code: ERROR_CODES.PLAN_ALREADY_REJECTED };
    }

    this.statusByPlan.set(planId, {
      status: 'APPROVED',
      reviewer,
      updated_at: new Date().toISOString(),
    });

    return { ok: true, idempotent: false, status: 'APPROVED' };
  }

  reject(planId, reviewer = 'system', reason = '') {
    const state = this.statusByPlan.get(planId);

    if (!state) {
      return { ok: false, error_code: ERROR_CODES.PLAN_NOT_FOUND };
    }

    if (state.status === 'REJECTED') {
      return { ok: true, idempotent: true, status: 'REJECTED' };
    }

    this.statusByPlan.set(planId, {
      status: 'REJECTED',
      reviewer,
      reason,
      updated_at: new Date().toISOString(),
    });

    return { ok: true, idempotent: false, status: 'REJECTED' };
  }

  canExecute(planId) {
    const state = this.statusByPlan.get(planId);
    return Boolean(state && state.status === 'APPROVED');
  }

  getStatus(planId) {
    return this.statusByPlan.get(planId)?.status ?? 'UNKNOWN';
  }
}

export function createApprovalGate() {
  return new ApprovalGate();
}
