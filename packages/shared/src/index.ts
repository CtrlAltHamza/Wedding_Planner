import { z } from 'zod';

export const applicationName = 'Wedding Planner';
export const uuidSchema = z.uuid();
export const emailSchema = z.string().trim().email().max(254).toLowerCase();
export const passwordSchema = z
  .string()
  .min(12)
  .max(128)
  .regex(/[a-z]/)
  .regex(/[A-Z]/)
  .regex(/[0-9]/)
  .regex(/[^a-zA-Z0-9]/);
export const signupSchema = z
  .object({
    displayName: z.string().trim().min(1).max(120),
    email: emailSchema,
    password: passwordSchema,
  })
  .strict();
export const loginSchema = z
  .object({ email: emailSchema, password: z.string().min(1).max(128) })
  .strict();
export const secretTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const verificationSchema = z.object({ token: secretTokenSchema }).strict();
export const resendVerificationSchema = z.object({ email: emailSchema }).strict();
export const emptyBodySchema = z.object({}).strict();
export type SignupInput = z.infer<typeof signupSchema>;

export const weddingRoleSchema = z.enum(['owner', 'editor', 'viewer']);
export type WeddingRole = z.infer<typeof weddingRoleSchema>;
export const memberRoleSchema = z.object({ role: weddingRoleSchema }).strict();
