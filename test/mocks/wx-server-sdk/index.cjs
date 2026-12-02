/**
 * 本地自动化测试用 wx-server-sdk 内存级 CloudDB / 事务 / 安全接口替身 (仅限 test/ 运行环境使用)
 */

function deepClone(val) {
  if (val === undefined || val === null) return val;
  return JSON.parse(JSON.stringify(val));
}

function makeNotFoundError(action = 'document.get') {
  const err = new Error(`errCode: -502005 | errMsg: ${action}:fail document does not exist`);
  err.errCode = -502005;
  err.errMsg = `${action}:fail document does not exist`;
  return err;
}

function createCmd(op, value) {
  return { __cmdOp: op, value };
}

const command = {
  gt: (v) => createCmd('gt', v),
  gte: (v) => createCmd('gte', v),
  lt: (v) => createCmd('lt', v),
  lte: (v) => createCmd('lte', v),
  eq: (v) => createCmd('eq', v),
  neq: (v) => createCmd('neq', v),
  in: (v) => createCmd('in', v),
  nin: (v) => createCmd('nin', v),
  exists: (v) => createCmd('exists', v)
};

function matchesValue(actual, expected) {
  if (expected && typeof expected === 'object' && expected.__cmdOp) {
    const target = expected.value;
    switch (expected.__cmdOp) {
      case 'gt': return actual > target;
      case 'gte': return actual >= target;
      case 'lt': return actual < target;
      case 'lte': return actual <= target;
      case 'eq': return actual === target;
      case 'neq': return actual !== target;
      case 'in': return Array.isArray(target) && target.includes(actual);
      case 'nin': return Array.isArray(target) && !target.includes(actual);
      case 'exists': return expected.value ? actual !== undefined : actual === undefined;
      default: return false;
    }
  }
  return actual === expected;
}

function matchesCondition(doc, cond) {
  if (!cond || typeof cond !== 'object') return true;
  for (const [key, expected] of Object.entries(cond)) {
    if (!matchesValue(doc[key], expected)) {
      return false;
    }
  }
  return true;
}

const store = new Map();

function ensureColMap(name) {
  let col = store.get(name);
  if (!col) {
    col = new Map();
    store.set(name, col);
  }
  return col;
}

function snapshotStore() {
  const snap = new Map();
  for (const [colName, docs] of store.entries()) {
    const colCopy = new Map();
    for (const [id, doc] of docs.entries()) {
      colCopy.set(id, deepClone(doc));
    }
    snap.set(colName, colCopy);
  }
  return snap;
}

function restoreStore(snap) {
  store.clear();
  for (const [colName, docs] of snap.entries()) {
    const colCopy = new Map();
    for (const [id, doc] of docs.entries()) {
      colCopy.set(id, deepClone(doc));
    }
    store.set(colName, colCopy);
  }
}

const sdk = {
  DYNAMIC_CURRENT_ENV: 'DYNAMIC_CURRENT_ENV',
  _transactionHook: null,
  _collectionHook: null,
  init() {},
  getWXContext() {
    return {};
  },
  openapi: {
    security: {
      async msgSecCheck() {
        return {
          errCode: 0,
          errMsg: 'openapi.security.msgSecCheck:ok',
          result: { suggest: 'pass', label: 100 }
        };
      }
    }
  },
  resetMemoryStore() {
    store.clear();
    sdk._transactionHook = null;
    sdk._collectionHook = null;
    delete dbInstance.createCollection;
  }
};

function createQuery(colName, cond = {}, orders = [], skipCount = 0, limitCount = Infinity) {
  const execute = () => {
    const col = ensureColMap(colName);
    let results = [];
    for (const doc of col.values()) {
      if (matchesCondition(doc, cond)) {
        results.push(deepClone(doc));
      }
    }
    for (const { field, direction } of orders) {
      const factor = direction === 'desc' ? -1 : 1;
      results.sort((a, b) => {
        if (a[field] === b[field]) return 0;
        return a[field] > b[field] ? factor : -factor;
      });
    }
    if (skipCount > 0 || Number.isFinite(limitCount)) {
      results = results.slice(skipCount, Number.isFinite(limitCount) ? skipCount + limitCount : undefined);
    }
    return results;
  };

  return {
    where(nextCond) {
      return createQuery(colName, { ...cond, ...(nextCond || {}) }, orders, skipCount, limitCount);
    },
    orderBy(field, direction = 'asc') {
      return createQuery(colName, cond, [...orders, { field, direction }], skipCount, limitCount);
    },
    skip(n) {
      return createQuery(colName, cond, orders, n, limitCount);
    },
    limit(n) {
      return createQuery(colName, cond, orders, skipCount, n);
    },
    async get() {
      return { data: execute() };
    },
    async count() {
      return { total: execute().length };
    }
  };
}

function getCollectionImpl(name) {
  if (typeof sdk._collectionHook === 'function') {
    const hooked = sdk._collectionHook(name);
    if (hooked) return hooked;
  }

  return {
    doc(docId) {
      return {
        async get() {
          const col = ensureColMap(name);
          const doc = col.get(docId);
          if (!doc) {
            throw makeNotFoundError('document.get');
          }
          return { data: deepClone(doc) };
        },
        async set({ data }) {
          const col = ensureColMap(name);
          const stored = { ...deepClone(data), _id: docId };
          col.set(docId, stored);
          return { _id: docId, stats: { updated: 1 } };
        },
        async update({ data }) {
          const col = ensureColMap(name);
          const existing = col.get(docId);
          if (!existing) {
            throw makeNotFoundError('document.update');
          }
          const updated = { ...existing, ...deepClone(data), _id: docId };
          col.set(docId, updated);
          return { stats: { updated: 1 } };
        },
        async remove() {
          const col = ensureColMap(name);
          const existed = col.delete(docId);
          return { stats: { removed: existed ? 1 : 0 } };
        }
      };
    },
    async add({ data }) {
      const col = ensureColMap(name);
      const id = data?._id || `mock_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const stored = { ...deepClone(data), _id: id };
      col.set(id, stored);
      return { _id: id };
    },
    where(cond) {
      return createQuery(name, cond);
    },
    orderBy(field, direction = 'asc') {
      return createQuery(name, {}, [{ field, direction }]);
    },
    limit(n) {
      return createQuery(name, {}, [], 0, n);
    },
    async get() {
      return createQuery(name).get();
    },
    async count() {
      return createQuery(name).count();
    }
  };
}

const dbInstance = {
  command,
  serverDate() {
    return new Date();
  },
  collection(name) {
    return getCollectionImpl(name);
  },
  async runTransaction(cb) {
    const runWithTrx = async (runner) => {
      const snap = snapshotStore();
      const trx = {
        collection(name) {
          return getCollectionImpl(name);
        },
        async rollback(reason) {
          restoreStore(snap);
          const err = new Error(typeof reason === 'string' ? reason : (reason?.message || 'Transaction rolled back'));
          throw err;
        }
      };
      try {
        return await runner(trx);
      } catch (err) {
        restoreStore(snap);
        throw err;
      }
    };

    if (typeof sdk._transactionHook === 'function') {
      return await sdk._transactionHook(cb, runWithTrx);
    }
    return await runWithTrx(cb);
  }
};

sdk.database = () => dbInstance;

module.exports = sdk;
