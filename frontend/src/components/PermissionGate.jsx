import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../lib/auth.jsx';

export function PermissionGate({ permission, anyOf, fallback = null, children }) {
  const { hasPermission, hasAnyPermission } = useAuth();
  const allowed = permission
    ? hasPermission(permission)
    : anyOf
      ? hasAnyPermission(...anyOf)
      : true;
  if (!allowed) return fallback;
  return children;
}

export function AccessDenied({ message = 'You do not have permission to view this section.' }) {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <div className="h-14 w-14 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mb-4">
        <ShieldAlert className="h-7 w-7" />
      </div>
      <h2 className="text-lg font-semibold font-display text-slate-900">Access Restricted</h2>
      <p className="text-sm text-slate-500 mt-1 max-w-md">{message}</p>
    </div>
  );
}
