import {
  applySave,
  canEdit,
  canView,
  describeAccess,
  Preset,
  PresetConfig,
  validateAccess,
  validatePresetConfig,
  visiblePresets,
} from '../src/core/presets';
import { canonical } from '../static/report/src/canonical';

const config: PresetConfig = {
  jql: 'project = SGSD',
  fieldIds: ['summary', 'customfield_10674'],
  reportType: 'status',
  statusMode: 'exclude',
  statusIds: ['10213'],
  calendarId: '__custom__',
  customHours: { workingDays: [1, 2, 3, 4, 5], dayStart: '09:00', dayEnd: '17:00', dayHours: { '5': { start: '09:00', end: '13:00' } }, holidays: [] },
  customZone: 'Europe/Berlin',
  timeZone: '',
  withTotal: true,
  timeWindow: { kind: 'last30' },
  hideEmpty: false,
  priorityIds: ['2'],
};

function preset(over: Partial<Preset> = {}): Preset {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Weekly SGSD',
    ownerId: 'owner',
    view: { audience: 'private', accountIds: [] },
    edit: { audience: 'private', accountIds: [] },
    config,
    createdAt: 1,
    updatedAt: 100,
    updatedBy: 'owner',
    ...over,
  };
}

describe('preset permissions', () => {
  it('private: only the owner', () => {
    const p = preset();
    expect(canView(p, 'owner') && canEdit(p, 'owner')).toBe(true);
    expect(canView(p, 'other')).toBe(false);
    expect(canEdit(p, 'other')).toBe(false);
  });

  it('view for everyone, edit for named people; editors can always view', () => {
    const p = preset({ view: { audience: 'everyone', accountIds: [] }, edit: { audience: 'users', accountIds: ['anna'] } });
    expect(canView(p, 'bob')).toBe(true);
    expect(canEdit(p, 'bob')).toBe(false);
    expect(canEdit(p, 'anna')).toBe(true);
    const q = preset({ edit: { audience: 'users', accountIds: ['anna'] } });
    expect(canView(q, 'anna')).toBe(true);
    expect(canView(q, 'bob')).toBe(false);
  });

  it('lists own presets first, then shared ones, hiding the rest', () => {
    const list = visiblePresets(
      [
        preset({ id: 'a', name: 'Zeta', ownerId: 'me' }),
        preset({ id: 'b', name: 'Alpha', view: { audience: 'users', accountIds: ['me'] } }),
        preset({ id: 'c', name: 'Hidden' }),
        preset({ id: 'd', name: 'Beta', ownerId: 'me' }),
      ],
      'me',
    );
    expect(list.map((p) => [p.name, p.mine, p.canEdit])).toEqual([
      ['Beta', true, true],
      ['Zeta', true, true],
      ['Alpha', false, false],
    ]);
  });

  it('describes access', () => {
    expect(describeAccess({ audience: 'private', accountIds: [] })).toBe('Only the owner');
    expect(describeAccess({ audience: 'everyone', accountIds: [] })).toBe('Everyone');
    expect(describeAccess({ audience: 'users', accountIds: ['a', 'b'] })).toBe('2 people');
  });
});

describe('preset validation', () => {
  it('keeps a valid config', () => {
    const r = validatePresetConfig(config);
    expect(r.errors).toEqual([]);
    expect(r.value).toEqual(config);
  });

  it('rejects bad values', () => {
    const r = validatePresetConfig({ ...config, reportType: 'x', statusIds: ['abc'], timeZone: 'Mars/Base', fieldIds: ['bad id'] });
    expect(r.errors).toEqual(expect.arrayContaining(['Invalid report type', 'Invalid statuses', 'Unknown time zone "Mars/Base"', 'Invalid fields']));
    expect(validatePresetConfig({ ...config, customHours: null }).errors).toContain('Custom hours are missing');
    expect(validatePresetConfig({ ...config, customHours: { ...config.customHours, dayHours: { '5': { start: '13:00', end: '09:00' } } } }).errors).toContain(
      'Custom hours: Friday working day must end after it starts',
    );
  });

  it('checks access lists', () => {
    expect(validateAccess({ audience: 'users', accountIds: [] }, 'Who can view').errors).toEqual(['Who can view: add at least one person']);
    expect(validateAccess({ audience: 'everyone', accountIds: ['x'] }, 'v').value).toEqual({ audience: 'everyone', accountIds: [] });
    expect(validateAccess({ audience: 'users', accountIds: ['a', 'a', 'b'] }, 'v').value.accountIds).toEqual(['a', 'b']);
    expect(validateAccess({ audience: 'users', accountIds: ['<script>'] }, 'v').errors).toEqual(['v: invalid user']);
    expect(validateAccess({ audience: 'all' }, 'v').errors).toEqual(['v: choose who has access']);
  });
});

describe('applySave', () => {
  const NEW_ID = '00000000-0000-4000-8000-000000000009';

  it('creates a private preset owned by the caller', () => {
    const r = applySave(null, { name: '  My   report ', config }, 'me', 500, NEW_ID);
    expect('preset' in r && r.preset).toMatchObject({ id: NEW_ID, name: 'My report', ownerId: 'me', view: { audience: 'private' }, edit: { audience: 'private' }, createdAt: 500 });
  });

  it('requires a name on create', () => {
    expect(applySave(null, { name: ' ', config }, 'me', 1, NEW_ID)).toEqual({ error: 'Enter a name for the preset' });
  });

  it('lets editors change settings and name, but not sharing', () => {
    const p = preset({ edit: { audience: 'users', accountIds: ['anna'] } });
    const ok = applySave(p, { name: 'Renamed', config: { ...config, jql: 'project = X' } }, 'anna', 200, NEW_ID);
    expect('preset' in ok && [ok.preset.name, ok.preset.config.jql, ok.preset.ownerId, ok.preset.updatedBy]).toEqual(['Renamed', 'project = X', 'owner', 'anna']);
    expect(applySave(p, { view: { audience: 'everyone', accountIds: [] } }, 'anna', 200, NEW_ID)).toEqual({ error: 'Only the owner can change who has access' });
  });

  it('refuses viewers', () => {
    const p = preset({ view: { audience: 'everyone', accountIds: [] } });
    const r = applySave(p, { config }, 'bob', 200, NEW_ID);
    expect('error' in r && r.error).toMatch(/only view/);
  });

  it('lets the owner share and keeps other fields', () => {
    const p = preset();
    const r = applySave(p, { view: { audience: 'everyone', accountIds: [] }, edit: { audience: 'users', accountIds: ['anna'] } }, 'owner', 200, NEW_ID);
    expect('preset' in r && r.preset).toMatchObject({ name: 'Weekly SGSD', config, view: { audience: 'everyone' }, edit: { audience: 'users', accountIds: ['anna'] } });
  });

  it('detects a save by someone else in between', () => {
    expect(applySave(preset(), { config, expectedUpdatedAt: 99 }, 'owner', 200, NEW_ID)).toEqual({
      error: 'Someone else changed this preset in the meantime. Load it again before saving.',
    });
    const r = applySave(preset(), { config, expectedUpdatedAt: 100 }, 'owner', 50, NEW_ID);
    expect('preset' in r && r.preset.updatedAt).toBe(101); // always moves forward, even with clock skew
  });
});

describe('canonical', () => {
  it('ignores key order and undefined keys', () => {
    expect(canonical({ b: 1, a: [{ y: 2, x: 1 }], c: undefined })).toBe(canonical({ a: [{ x: 1, y: 2 }], b: 1 }));
    expect(canonical({ a: 1 })).not.toBe(canonical({ a: 2 }));
  });
});
