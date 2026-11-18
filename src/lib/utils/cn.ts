// className helper: merge di clsx + twMerge (tailwind-merge).
// Usato in TUTTI i componenti per combinare conditional classNames.

import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
