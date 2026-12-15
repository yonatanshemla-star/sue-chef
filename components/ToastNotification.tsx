"use client";

import React from "react";
import { CheckCircle, AlertTriangle, Info, X } from "lucide-react";

export type ToastType = "success" | "error" | "info";

export interface ToastItem {
  id: string;
  title: string;
  details?: string;
  type: ToastType;
}

interface ToastNotificationProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export default function ToastNotification({ toasts, onDismiss }: ToastNotificationProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      dir="rtl"
      className="fixed bottom-5 left-5 z-[9999] flex flex-col gap-3 max-w-sm w-[calc(100vw-2.5rem)] pointer-events-none"
    >
      {toasts.map((toast) => {
        const styles =
          toast.type === "success"
            ? "bg-emerald-950/95 border-emerald-500/40 text-emerald-50"
            : toast.type === "error"
            ? "bg-rose-950/95 border-rose-500/40 text-rose-50"
            : "bg-slate-900/95 border-indigo-500/40 text-slate-50";

        const Icon =
          toast.type === "success"
            ? CheckCircle
            : toast.type === "error"
            ? AlertTriangle
            : Info;

        const iconColor =
          toast.type === "success"
            ? "text-emerald-400"
            : toast.type === "error"
            ? "text-rose-400"
            : "text-indigo-400";

        return (
          <div
            key={toast.id}
            role="status"
            className={`pointer-events-auto rounded-2xl border backdrop-blur-xl shadow-2xl p-4 flex items-start gap-3 animate-in fade-in slide-in-from-bottom-4 duration-200 ${styles}`}
          >
            <Icon className={`w-5 h-5 flex-shrink-0 mt-0.5 ${iconColor}`} />
            <div className="flex-1 min-w-0 text-right">
              <p className="font-bold text-sm leading-snug">{toast.title}</p>
              {toast.details && (
                <p className="text-xs opacity-90 mt-1 whitespace-pre-line max-h-40 overflow-y-auto leading-relaxed">
                  {toast.details}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="סגור התראה"
              className="p-1 rounded-lg opacity-70 hover:opacity-100 hover:bg-white/10 transition-all flex-shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
