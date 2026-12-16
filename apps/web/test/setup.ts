import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Vitest 5 + jsdom 31's built-in URL.createObjectURL throws on jsdom Blobs; stub cleanly in test env
URL.createObjectURL = vi.fn(() => 'blob:mock-object-url');
URL.revokeObjectURL = vi.fn();

if (typeof globalThis.ClipboardItem === 'undefined') {
  class MockClipboardItem {
    readonly types: readonly string[];
    readonly items: Record<string, Blob | Promise<Blob>>;

    constructor(items: Record<string, Blob | Promise<Blob>>) {
      this.items = items;
      this.types = Object.keys(items);
    }

    async getType(type: string): Promise<Blob> {
      const val = this.items[type];
      if (!val) throw new Error(`Missing clipboard type ${type}`);
      return await val;
    }
  }

  Object.defineProperty(globalThis, 'ClipboardItem', {
    configurable: true,
    writable: true,
    value: MockClipboardItem,
  });
}

afterEach(() => {
  cleanup();
});
