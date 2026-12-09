import { BadRequestException } from '@nestjs/common';

export const MAX_TND_MILLIMES = 2_147_483_647;

export function tndToMillimes(amount: number, allowZero = false): number {
  const scaled = amount * 1000;
  const millimes = Math.round(scaled);
  if (
    !Number.isFinite(amount) ||
    !Number.isSafeInteger(millimes) ||
    Math.abs(scaled - millimes) > 1e-8 ||
    millimes > MAX_TND_MILLIMES ||
    (allowZero ? millimes < 0 : millimes < 1)
  ) {
    throw new BadRequestException(
      'Amounts must be in TND millimes and within the supported range',
    );
  }
  return millimes;
}

export function millimesToTnd(millimes: number): number {
  return millimes / 1000;
}
