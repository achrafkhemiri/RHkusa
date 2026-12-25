import jwt from 'jsonwebtoken';
import { NotificationsGateway, userRoom } from './notifications.gateway';

describe('NotificationsGateway', () => {
  const secret = 'test-only-access-secret-for-jest-0123456789';
  let previousSecret: string | undefined;
  const findUnique = jest.fn();
  const gateway = new NotificationsGateway({
    user: { findUnique },
  } as never);
  const handshake = (token?: unknown) =>
    ({ handshake: { auth: { token } } }) as never;

  beforeAll(() => {
    previousSecret = process.env.JWT_ACCESS_SECRET;
    process.env.JWT_ACCESS_SECRET = secret;
  });
  afterAll(() => {
    process.env.JWT_ACCESS_SECRET = previousSecret;
  });
  beforeEach(() => findUnique.mockReset());

  it('accepte un jeton valide d’un compte actif', async () => {
    findUnique.mockResolvedValue({ id: 'u1', status: 'ACTIVE' });
    const token = jwt.sign({ sub: 'u1' }, secret, { expiresIn: 60 });
    const data = await gateway.authenticate(handshake(token));
    expect(data.userId).toBe('u1');
    expect(data.expiresAt).toBeGreaterThan(Date.now());
  });

  it('refuse sans jeton, avec un jeton invalide ou expiré', async () => {
    await expect(gateway.authenticate(handshake())).rejects.toThrow();
    await expect(gateway.authenticate(handshake('abc'))).rejects.toThrow();
    const wrong = jwt.sign({ sub: 'u1' }, 'another-secret-another-secret-0000');
    await expect(gateway.authenticate(handshake(wrong))).rejects.toThrow();
    const expired = jwt.sign(
      { sub: 'u1', exp: Math.floor(Date.now() / 1000) - 10 },
      secret,
    );
    await expect(gateway.authenticate(handshake(expired))).rejects.toThrow();
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('refuse un compte inactif ou supprimé', async () => {
    const token = jwt.sign({ sub: 'u1' }, secret, { expiresIn: 60 });
    findUnique.mockResolvedValueOnce({ id: 'u1', status: 'INACTIVE' });
    await expect(gateway.authenticate(handshake(token))).rejects.toThrow();
    findUnique.mockResolvedValueOnce(null);
    await expect(gateway.authenticate(handshake(token))).rejects.toThrow();
  });

  it('rejoint la salle du compte et n’émet que vers elle', async () => {
    const join = jest.fn();
    const socket = { data: { userId: 'u1' }, join, disconnect: jest.fn() };
    await gateway.handleConnection(socket as never);
    expect(join).toHaveBeenCalledWith(userRoom('u1'));

    const emit = jest.fn();
    const to = jest.fn(() => ({ emit }));
    (gateway as unknown as { server: unknown }).server = { to };
    gateway.emitToUser('u1', 'notification', { id: 'n1' });
    expect(to).toHaveBeenCalledWith('user:u1');
    expect(emit).toHaveBeenCalledWith('notification', { id: 'n1' });
  });

  it('coupe une connexion non authentifiée', async () => {
    const disconnect = jest.fn();
    const join = jest.fn();
    await gateway.handleConnection({ data: {}, join, disconnect } as never);
    expect(disconnect).toHaveBeenCalledWith(true);
    expect(join).not.toHaveBeenCalled();
  });
});
