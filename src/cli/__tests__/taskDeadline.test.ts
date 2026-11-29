import { describe, it, expect } from 'vitest';
import { applyDeadlineMove, deadlineOperands, downstreamOf, parseTasks, planDeadlineMove, resolveDeadlineSpec, resolveTasks } from '../commands/task';

// a -> b -> c (c waits on b, b on a); d waits on c but is done; e waits on d
// and has dates; f waits on a with no dates; g is unrelated. Steps chain by
// ORDERED after a.
const FILE = `* TODO A
  DEADLINE: <2026-12-01 Tue>
  :PROPERTIES:
  :ID: a
  :END:
* TODO B
  SCHEDULED: <2026-12-02 Wed 09:00> DEADLINE: <2026-12-04 Fri -2d>
  :PROPERTIES:
  :ID: b
  :DEPENDS: id:a
  :END:
* TODO C
  DEADLINE: <2026-12-10 Thu +1w>
  :PROPERTIES:
  :ID: c
  :DEPENDS: id:b
  :END:
* DONE D
  DEADLINE: <2026-12-11 Fri>
  :PROPERTIES:
  :ID: d
  :DEPENDS: id:c
  :END:
* TODO E
  SCHEDULED: <2026-12-14 Mon>
  :PROPERTIES:
  :ID: e
  :DEPENDS: id:d
  :END:
* TODO F
  :PROPERTIES:
  :ID: f
  :DEPENDS: id:a
  :END:
* TODO G
  DEADLINE: <2026-12-20 Sun>
  :PROPERTIES:
  :ID: g
  :END:
* TODO No deadline
  :PROPERTIES:
  :ID: nodl
  :END:
* TODO Waits on no deadline
  DEADLINE: <2026-12-21 Mon>
  :PROPERTIES:
  :ID: w
  :DEPENDS: id:nodl
  :END:
`;

const load = () => resolveTasks(parseTasks(FILE, '/p/f.org')).byId;
const day = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

describe('scimax task deadline', () => {
    it('lists the whole downstream chain the editor would move, through done tasks', () => {
        const plan = planDeadlineMove(load(), 'a', day('2026-12-04'))!;
        expect(plan.days).toBe(3);
        expect(plan.dependents.map(d => d.task.id)).toEqual(['b', 'c', 'e']);
        const b = plan.dependents[0];
        expect(b.scheduledTo).toBe('2026-12-05 Sat');
        expect(b.deadlineTo).toBe('2026-12-07 Mon');
        expect(plan.dependents.find(d => d.task.id === 'e')!.deadlineTo).toBeNull();
    });

    it('offers nothing when the deadline does not change or the task had none', () => {
        expect(planDeadlineMove(load(), 'a', day('2026-12-01'))!.dependents).toEqual([]);
        const plan = planDeadlineMove(load(), 'nodl', day('2026-12-15'))!;
        expect(plan.days).toBe(0);
        expect(plan.dependents).toEqual([]);
    });

    it('rewrites the dates, keeping times, repeaters and warnings', () => {
        const byId = load();
        const plan = planDeadlineMove(byId, 'a', day('2026-12-04'))!;
        const lines = FILE.split('\n');
        const out = applyDeadlineMove(lines, plan.days, plan.to, byId.get('a')!.lineNumber,
            plan.dependents.filter(d => d.task.id !== 'c').map(d => d.task.lineNumber)).join('\n');
        expect(out).toContain('  DEADLINE: <2026-12-04 Fri>\n  :PROPERTIES:\n  :ID: a');
        expect(out).toContain('SCHEDULED: <2026-12-05 Sat 09:00> DEADLINE: <2026-12-07 Mon -2d>');
        expect(out).toContain('DEADLINE: <2026-12-10 Thu +1w>'); // c left alone
        expect(out).toContain('SCHEDULED: <2026-12-17 Thu>');    // e moved
        expect(out).toContain('DEADLINE: <2026-12-11 Fri>');     // done d untouched
        expect(out).toContain('DEADLINE: <2026-12-20 Sun>');     // unrelated g untouched
    });

    it('adds a deadline line to a task that had none', () => {
        const byId = load();
        const t = byId.get('nodl')!;
        const out = applyDeadlineMove(FILE.split('\n'), 0, day('2026-12-15'), t.lineNumber, []);
        expect(out[t.lineNumber]).toBe('  DEADLINE: <2026-12-15 Tue>');
        expect(out.length).toBe(FILE.split('\n').length + 1);
    });

    it('reads relative specs from the current deadline, other specs as dates', () => {
        const cur = day('2026-12-01');
        expect(resolveDeadlineSpec('+3d', cur)).toEqual(day('2026-12-04'));
        expect(resolveDeadlineSpec('-1w', cur)).toEqual(day('2026-11-24'));
        expect(resolveDeadlineSpec('+1m', cur)).toEqual(day('2027-01-01'));
        expect(resolveDeadlineSpec('+2d', undefined, day('2026-11-29'))).toEqual(day('2026-12-01'));
        expect(resolveDeadlineSpec('2026-12-15', cur)).toEqual(day('2026-12-15'));
        expect(resolveDeadlineSpec('not a date', cur)).toBeNull();
    });

    it('task show: downstream includes tasks reached through others', () => {
        const ds = downstreamOf(load(), 'a');
        expect(ds.map(d => [d.task.id, d.via])).toEqual([['b', 'a'], ['f', 'a'], ['c', 'b'], ['e', 'd']]);
    });
});

describe('deadlineOperands', () => {
    const isId = (x: string) => x === 'a' || x === 'b';
    const ops = (operands: string[], flags: Record<string, string | boolean>) => {
        const f = { ...flags };
        return { ops: deadlineOperands(operands, f, isId), flags: f };
    };

    it('leaves operands alone when the flag took no value', () => {
        expect(ops(['a', '+3d'], { shift: true })).toEqual({ ops: ['a', '+3d'], flags: { shift: true } });
    });

    it('puts a date the flag took after the id', () => {
        expect(ops(['a'], { shift: '2026-12-15' }).ops).toEqual(['a', '2026-12-15']);
    });

    it('keeps a two-word date in order', () => {
        expect(ops(['a', 'monday'], { shift: 'next' }).ops).toEqual(['a', 'next', 'monday']);
    });

    it('puts an id the flag took first', () => {
        const r = ops(['2026-12-15'], { 'no-shift': 'b' });
        expect(r.ops).toEqual(['b', '2026-12-15']);
        expect(r.flags['no-shift']).toBe(true);
    });

    it('puts an id first ahead of a two-word date', () => {
        expect(ops(['next', 'monday'], { shift: 'a' }).ops).toEqual(['a', 'next', 'monday']);
    });
});
