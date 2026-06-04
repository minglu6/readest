// matchMedia mock
if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

const hasCompleteStorage = (value: unknown): value is Storage =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Storage).getItem === 'function' &&
  typeof (value as Storage).setItem === 'function' &&
  typeof (value as Storage).removeItem === 'function' &&
  typeof (value as Storage).clear === 'function' &&
  typeof (value as Storage).key === 'function';

const createMemoryStorage = (): Storage => {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
};

const installStorageIfMissing = (property: 'localStorage' | 'sessionStorage') => {
  if (typeof window === 'undefined') return;

  const storage = window[property] ?? globalThis[property];
  if (hasCompleteStorage(storage)) return;

  const memoryStorage = createMemoryStorage();
  Object.defineProperty(window, property, {
    configurable: true,
    value: memoryStorage,
  });
  Object.defineProperty(globalThis, property, {
    configurable: true,
    value: memoryStorage,
  });
};

installStorageIfMissing('localStorage');
installStorageIfMissing('sessionStorage');

if (typeof window !== 'undefined' && typeof window.StorageEvent === 'function') {
  const NativeStorageEvent = window.StorageEvent;
  const PatchedStorageEvent = function (
    type: string,
    eventInitDict?: StorageEventInit,
  ): StorageEvent {
    try {
      return new NativeStorageEvent(type, eventInitDict);
    } catch (error) {
      if (!eventInitDict?.storageArea) throw error;

      const fallback = new NativeStorageEvent(type, {
        ...eventInitDict,
        storageArea: null,
      });
      Object.defineProperty(fallback, 'storageArea', {
        configurable: true,
        value: eventInitDict.storageArea,
      });
      return fallback;
    }
  } as typeof StorageEvent;

  Object.setPrototypeOf(PatchedStorageEvent, NativeStorageEvent);
  PatchedStorageEvent.prototype = NativeStorageEvent.prototype;
  window.StorageEvent = PatchedStorageEvent;
  globalThis.StorageEvent = PatchedStorageEvent;
}
