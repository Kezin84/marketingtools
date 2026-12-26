import type { Component } from 'vue';

/** Một nút lọc trên danh sách tin nhắn */
export interface ListChip {
  id: string;
  label: string;
  on: boolean;
  count?: number;
  icon?: Component;
  title?: string;
}

/** So tên và nội dung không phân biệt dấu */
export const foldText = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();
