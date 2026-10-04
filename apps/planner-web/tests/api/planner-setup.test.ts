import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPlannerSetup, listPlannerFarms, savePlannerSetup } from '../../src/app/api.js';

afterEach(() => vi.unstubAllGlobals());

const setup = {
  planner: 'Mwaya',
  operator: 'Family operator',
  operatorLanguage: 'Chichewa',
  farm: 'Maone family piggery',
  location: 'Maone, Limbe',
  useLocation: false,
  water: ['Manual'],
  date: '2026-09-01',
  crops: [],
  livestock: [
    {
      type: 'Pigs',
      identifier: 'Family piggery',
      place: '',
      count: null,
      countState: 'unknown' as const,
    },
  ],
  goal: 'Establish a reliable baseline',
  places: ['Pig pens'],
};
const record = {
  ...setup,
  farmId: '10000000-0000-4000-8000-000000000001',
  version: 1,
  createdAt: '2026-09-01T10:00:00.000Z',
  updatedAt: '2026-09-01T10:00:00.000Z',
};

describe('planner setup client', () => {
  it('creates setup and sends optimistic version data on later saves', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(record), { status: 200 }));
    vi.stubGlobal('fetch', fetcher);

    await expect(savePlannerSetup(setup, { farmId: record.farmId, version: 1 })).resolves.toEqual(
      record,
    );
    expect(String(fetcher.mock.calls[0]?.[0])).toContain(`/farms/${record.farmId}/setup`);
    expect(fetcher.mock.calls[0]?.[1]?.method).toBe('PUT');
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({ 'if-match': '"1"' });
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toEqual(setup);
  });

  it('creates the farm before creating its setup resource', async () => {
    const farm = {
      id: record.farmId,
      name: setup.farm,
      countryCode: 'MW',
      locality: setup.location,
      description: setup.goal,
      plannerLanguage: 'en',
      operatorLanguage: setup.operatorLanguage,
      plannerLabel: setup.planner,
      operatorLabel: setup.operator,
      version: 1,
      createdAt: record.createdAt,
      places: [],
      crops: [],
      livestock: [],
      readiness: {
        goalsReady: false,
        operatorReady: false,
        observationReady: false,
        syncReady: false,
        limitations: [],
      },
    };
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(farm), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(record), { status: 200 }));
    vi.stubGlobal('fetch', fetcher);

    await expect(savePlannerSetup(setup)).resolves.toEqual(record);
    expect(String(fetcher.mock.calls[0]?.[0])).toMatch(/\/farms$/);
    expect(fetcher.mock.calls[0]?.[1]?.method).toBe('POST');
    expect(fetcher.mock.calls[1]?.[1]?.headers).toMatchObject({ 'if-none-match': '*' });
  });

  it('hydrates setup by farm ID', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(record), { status: 200 }));
    vi.stubGlobal('fetch', fetcher);

    await expect(getPlannerSetup(record.farmId)).resolves.toEqual(record);
    expect(String(fetcher.mock.calls[0]?.[0])).toContain(`/farms/${record.farmId}/setup`);
  });

  it('discovers persisted farms when browser identity is absent', async () => {
    const farm = {
      id: record.farmId,
      name: setup.farm,
      countryCode: 'MW',
      locality: setup.location,
      description: setup.goal,
      plannerLanguage: 'en',
      operatorLanguage: setup.operatorLanguage,
      plannerLabel: setup.planner,
      operatorLabel: setup.operator,
      version: 1,
      createdAt: record.createdAt,
      places: [],
      crops: [],
      livestock: [],
      readiness: {
        goalsReady: false,
        operatorReady: false,
        observationReady: false,
        syncReady: false,
        limitations: [],
      },
    };
    const fetcher = vi.fn(async () => new Response(JSON.stringify([farm]), { status: 200 }));
    vi.stubGlobal('fetch', fetcher);

    await expect(listPlannerFarms()).resolves.toEqual([farm]);
    expect(String(fetcher.mock.calls[0]?.[0])).toMatch(/\/farms$/);
  });
});
