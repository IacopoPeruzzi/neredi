// Hook: stato UI globale (sidebar, modali, notifiche, toast, theme).
// Pure client-side, nessuna chiamata DB.

import { useStable } from "./useStable";
import { useState, useCallback, useEffect } from "react";

export interface Toast {
  id: string;
  message: string;
  type: "success" | "error" | "info";
}

export interface ConfirmDialog {
  open: boolean;
  title: string;
  message: string;
  onConfirm: () => void;
  confirmLabel?: string;
  cancelLabel?: string;
  onCancel?: () => void;
  persistent?: boolean;
  tone?: "danger" | "primary";
  extra?: { label: string; onClick: () => void };
}

export interface Notification {
  id: string;
  message: string;
  type: "info" | "warning";
  timestamp: number;
}

const LS_RIGHT_SIDEBAR = "didi_right_sidebar_open";
export const LS_LEFT_SIDEBAR = "didi_left_sidebar_open";
export const LS_RIGHT_SIDEBAR_WIDTH = "didi_right_sidebar_width";

export function useUI() {
  const [isRightSidebarOpen, setRightSidebarOpen] = useState(() => {
    try {
      return localStorage.getItem(LS_RIGHT_SIDEBAR) === "true";
    } catch {
      return true;
    }
  });
  const [isLeftSidebarOpen, setLeftSidebarOpen] = useState(() => {
    try {
      return localStorage.getItem(LS_LEFT_SIDEBAR) !== "false";
    } catch {
      return true;
    }
  });
  const [rightSidebarWidth, setRightSidebarWidth] = useState(() => {
    try {
      const v = localStorage.getItem(LS_RIGHT_SIDEBAR_WIDTH);
      const parsed = v ? parseInt(v, 10) : 360;
      return Number.isFinite(parsed) ? parsed : 360;
    } catch {
      return 360;
    }
  });
  const [isResizing, setIsResizing] = useState(false);

  const [toasts, setToasts] = useState<Toast[]>([]);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialog | null>(null);
  const [notification, setNotification] = useState<Notification | null>(null);

  const toggleRightSidebar = useCallback(() => {
    setRightSidebarOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(LS_RIGHT_SIDEBAR, String(next));
      } catch {
        /* noop */
      }
      return next;
    });
  }, []);

  const toggleLeftSidebar = useCallback(() => {
    setLeftSidebarOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(LS_LEFT_SIDEBAR, String(next));
      } catch {
        /* noop */
      }
      return next;
    });
  }, []);

  const addToast = useCallback((message: string, type: Toast["type"] = "info") => {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    setToasts((prev) => [...prev.slice(-4), { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showConfirm = useCallback(
    (title: string, message: string, onConfirm: () => void, extra: Partial<Omit<ConfirmDialog, "open" | "title" | "message" | "onConfirm">> = {}) => {
      setConfirmDialog({ open: true, title, message, onConfirm, ...extra });
    },
    [],
  );

  const closeConfirm = useCallback(() => {
    setConfirmDialog(null);
  }, []);

  const showNotification = useCallback(
    (message: string, type: "info" | "warning" = "info") => {
      const id = Date.now().toString(36);
      setNotification({ id, message, type, timestamp: Date.now() });
      setTimeout(() => {
        setNotification((prev) => (prev?.id === id ? null : prev));
      }, 5000);
    },
    [],
  );

  return useStable({
    isRightSidebarOpen,
    toggleRightSidebar,
    isLeftSidebarOpen,
    toggleLeftSidebar,
    rightSidebarWidth,
    setRightSidebarWidth,
    isResizing,
    setIsResizing,
    toasts,
    addToast,
    removeToast,
    confirmDialog,
    showConfirm,
    closeConfirm,
    notification,
    showNotification,
  });
}
