// The roles guard must honour roles declared on a whole controller, not only
// on individual methods — the admin API declares @Role('admin') on the class.
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';
import { Role } from './role.decorator';

@Role('admin')
class AdminOnlyController {
  list() {}
}

class OpenController {
  list() {}
}

const contextFor = (controller: any, user: any) =>
  ({
    getHandler: () => controller.prototype.list,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as any;

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());

  it('allows an admin into an admin-only controller', () => {
    expect(guard.canActivate(contextFor(AdminOnlyController, { userId: 'a', role: 'admin' }))).toBe(true);
  });

  it('blocks a logged-in non-admin from an admin-only controller', () => {
    expect(guard.canActivate(contextFor(AdminOnlyController, { userId: 'c', role: 'client' }))).toBe(false);
  });

  it('blocks a token without a role', () => {
    expect(guard.canActivate(contextFor(AdminOnlyController, { userId: 'c' }))).toBe(false);
  });

  it('allows anyone through when no role is required', () => {
    expect(guard.canActivate(contextFor(OpenController, { userId: 'c', role: 'client' }))).toBe(true);
  });
});
