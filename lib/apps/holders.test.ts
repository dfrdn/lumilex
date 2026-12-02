import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isAppInstalled } from './gate';
import { HOLDER_ROLES, appForHolderRole, refuseHolderRoleWhileOff } from './holders';

vi.mock('./gate', () => ({ isAppInstalled: vi.fn() }));
vi.mock('@/lib/tenancy/service-db', () => ({ getServiceDbForFirm: vi.fn() }));
const installed = vi.mocked(isAppInstalled);

const FIRM = '00000000-0000-4000-8000-00000000000a';

describe('holder roles', () => {
  beforeEach(() => vi.clearAllMocks());

  it('name the app each role lives inside, and nothing for an ordinary role', () => {
    for (const [appId, roles] of Object.entries(HOLDER_ROLES)) {
      for (const role of roles) expect(appForHolderRole(role)).toBe(appId);
    }
    expect(appForHolderRole('lawyer')).toBeNull();
    expect(appForHolderRole(null)).toBeNull();
  });

  it('refuse giving a liaison role while Liaison is off', async () => {
    installed.mockResolvedValue(false);
    const refused = await refuseHolderRoleWhileOff(FIRM, 'liaison_officer');
    expect(refused?.status).toBe(409);
    expect(await refused?.json()).toMatchObject({ error: 'app_not_installed', app: 'liaison' });
    expect(installed).toHaveBeenCalledWith(FIRM, 'liaison');
  });

  it('allow it while Liaison is installed, and never ask for an ordinary role', async () => {
    installed.mockResolvedValue(true);
    expect(await refuseHolderRoleWhileOff(FIRM, 'chief_liaison_officer')).toBeNull();
    installed.mockClear();
    expect(await refuseHolderRoleWhileOff(FIRM, 'partner')).toBeNull();
    expect(installed).not.toHaveBeenCalled();
  });
});
