import { BadRequestException } from '@nestjs/common';
import { ZodType, ZodTypeDef } from 'zod';

export function parse<T>(schema: ZodType<T, ZodTypeDef, any>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) {
    throw new BadRequestException({ message: r.error.issues[0]?.message ?? 'بيانات غير صالحة', issues: r.error.issues });
  }
  return r.data;
}
