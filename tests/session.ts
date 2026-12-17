// Chrome serializes session values. Tests must not share live objects with the worker.
export function sessionStorageMock() {
  const data: Record<string, unknown> = {};
  return {
    async getKeys() {
      return Object.keys(data);
    },
    async get(keys: string | string[]) {
      const result: Record<string, unknown> = {};
      for (const key of [keys].flat()) {
        if (Object.hasOwn(data, key)) {
          result[key] = data[key];
        }
      }
      return structuredClone(result);
    },
    async set(items: Record<string, unknown>) {
      Object.assign(data, structuredClone(items));
    },
    async remove(keys: string[]) {
      for (const key of keys) {
        delete data[key];
      }
    },
  };
}
