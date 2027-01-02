/**
 * Soft delete helpers for HRMS business-critical entities.
 * Standard queries exclude soft-deleted rows (deletedAt: null).
 * Authorized admins can inspect archived rows via ?archived=true or ?includeDeleted=true.
 */
export function buildSoftDeleteWhere(query = {}, canViewArchived = false) {
  if (!canViewArchived) return { deletedAt: null };
  if (query.archived === 'true' || query.onlyDeleted === 'true') {
    return { deletedAt: { not: null } };
  }
  if (query.includeDeleted === 'true') {
    return {};
  }
  return { deletedAt: null };
}

export function softDeleteData(userId = null) {
  return {
    deletedAt: new Date(),
    deletedById: userId || null,
  };
}

export function restoreData() {
  return {
    deletedAt: null,
    deletedById: null,
  };
}
