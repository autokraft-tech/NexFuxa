'use strict';

// Invoked only by the native storage adapter, on its serialized SQLite connection.
async function migrate(ensureColumn, run) {
    await ensureColumn('chronicle', 'provider', 'TEXT');
    await ensureColumn('alarms', 'provider', 'TEXT');
    await run('CREATE UNIQUE INDEX IF NOT EXISTS external_occurrence ON chronicle(nametype) WHERE provider IS NOT NULL');
    await run('CREATE INDEX IF NOT EXISTS alarm_time ON chronicle(ontime, nametype)');
    await run('CREATE INDEX IF NOT EXISTS alarm_history_page ON chronicle(ontime, Sn)');
    await run('CREATE INDEX IF NOT EXISTS native_alarms ON alarms(nametype) WHERE provider IS NULL');
    await run('CREATE TABLE IF NOT EXISTS alarm_provider_sync (source TEXT PRIMARY KEY, through INTEGER NOT NULL)');
}

async function save(run, all, changes, source, through) {
    const names = JSON.stringify(changes.map(row => row.name));
    await run('BEGIN IMMEDIATE');
    try {
        const previous = await all(`SELECT provider FROM chronicle WHERE provider IS NOT NULL
            AND nametype IN (SELECT value FROM json_each(?))`, [names]);
        const rows = new Map(previous.map(({ provider }) => {
            const row = JSON.parse(provider);
            return [row.name, row];
        }));
        for (const next of changes) {
            const old = rows.get(next.name);
            if (old) {
                if (old.ontime !== next.ontime) throw new Error('Conflicting occurrence time');
                // Late snapshots and history must never undo either transition.
                if (old.acktime) {
                    next.acktime = old.acktime;
                    next.userack = old.userack;
                }
                next.offtime ||= old.offtime;
                if (next.historical || old.version > next.version) {
                    Object.assign(next, { text: old.text, value: old.value, version: old.version });
                }
            }
            next.status = next.offtime ? 'NF' : next.acktime ? 'NA' : 'N';
            next.active = !next.message && (!next.offtime || (next.requiresConfirmation && !next.acktime));
            rows.set(next.name, next);
        }
        const batch = JSON.stringify([...rows.values()]);
        await run(`INSERT INTO chronicle(nametype,type,status,text,grp,ontime,offtime,acktime,userack,value,provider)
            SELECT value->>'name',value->>'type',value->>'status',value->>'text',value->>'group',
            value->>'ontime',value->>'offtime',value->>'acktime',value->>'userack',value->>'value',value
            FROM json_each(?) WHERE true
            ON CONFLICT(nametype) WHERE provider IS NOT NULL DO UPDATE SET
            type=excluded.type,status=excluded.status,text=excluded.text,grp=excluded.grp,offtime=excluded.offtime,
            acktime=excluded.acktime,userack=excluded.userack,value=excluded.value,provider=excluded.provider`, [batch]);
        await run(`DELETE FROM alarms WHERE provider IS NOT NULL AND nametype IN
            (SELECT value->>'name' FROM json_each(?) WHERE NOT value->>'active')`, [batch]);
        await run(`INSERT INTO alarms(nametype,type,status,ontime,offtime,acktime,provider)
            SELECT value->>'name',value->>'type',value->>'status',value->>'ontime',value->>'offtime',
            value->>'acktime',value FROM json_each(?) WHERE value->>'active'
            AND (NOT value->>'historical' OR value->>'name' IN (SELECT nametype FROM alarms WHERE provider IS NOT NULL))
            ON CONFLICT(nametype) DO UPDATE SET type=excluded.type,status=excluded.status,offtime=excluded.offtime,
            acktime=excluded.acktime,provider=excluded.provider WHERE alarms.provider IS NOT NULL`, [batch]);
        if (through) {
            await run(`INSERT INTO alarm_provider_sync VALUES(?,?)
                ON CONFLICT(source) DO UPDATE SET through=max(through,excluded.through)`, [source, through]);
        }
        await run('COMMIT');
        return [...rows.values()];
    } catch (error) {
        await run('ROLLBACK');
        throw error;
    }
}

// Keep the native time range and use Sn to break ties without skipping simultaneous events.
const pageSize = 512;
function readPage(db, sql, params, page) {
    sql += ' AND Sn <= ?';
    params.push(page.ceiling);
    if (page.before) {
        sql += ' AND (ontime, Sn) < (?, ?)';
        params.push(page.before.ontime, page.before.Sn);
    }
    sql += ' ORDER BY ontime DESC, Sn DESC LIMIT ?';
    params.push(pageSize);
    return new Promise((resolve, reject) => db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows)));
}

// Adapt the public storage methods together so native reads never see half a
// provider transaction and native writes cannot begin a nested transaction.
function attach(native, database, run, ensureColumn) {
    let pending = Promise.resolve();
    const all = (sql, params) => new Promise((resolve, reject) => {
        database().all(sql, params, (err, rows) => err ? reject(err) : resolve(rows));
    });
    const operations = {
        ...native,
        async init(...args) {
            await native.close();
            const existed = await native.init(...args);
            await migrate(ensureColumn, run);
            return existed;
        },
        saveProvider: (...args) => save(run, all, ...args),
        getNativeAlarms: () => all('SELECT * FROM alarms WHERE provider IS NULL', []),
        historyCeiling: async () => (await all('SELECT max(Sn) AS last FROM chronicle', []))[0].last,
        providerProgress: async source =>
            (await all('SELECT through FROM alarm_provider_sync WHERE source=?', [source]))[0]?.through
    };
    const storage = {};
    for (const [name, operation] of Object.entries(operations)) {
        storage[name] = (...args) => {
            const result = pending.then(() => operation(...args));
            pending = result.catch(() => {});
            return result;
        };
    }
    // Release the queue between batches so that writes and status reads can interleave.
    storage.visitHistory = async (from, to, visit) => {
        const page = { ceiling: await storage.historyCeiling() };
        if (page.ceiling == null) return;
        for (;;) {
            const rows = await storage.getAlarmsHistory(from, to, page);
            visit(rows);
            if (rows.length < pageSize) return;
            page.before = rows.at(-1);
        }
    };
    return storage;
}

module.exports = { attach, readPage };
