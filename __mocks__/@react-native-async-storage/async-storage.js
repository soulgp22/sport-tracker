const store = new Map();

export default {
  getItem: jest.fn(async (key) => store.get(key) ?? null),
  setItem: jest.fn(async (key, value) => {
    store.set(key, value);
  }),
  removeItem: jest.fn(async (key) => {
    store.delete(key);
  }),
  multiGet: jest.fn(async (keys) => keys.map((key) => [key, store.get(key) ?? null])),
  multiSet: jest.fn(async (rows) => {
    for (const [key, value] of rows) store.set(key, value);
  }),
  multiRemove: jest.fn(async (keys) => {
    for (const key of keys) store.delete(key);
  }),
  clear: jest.fn(async () => {
    store.clear();
  }),
  getAllKeys: jest.fn(async () => [...store.keys()]),
};

export { store };
