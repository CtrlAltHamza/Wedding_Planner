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

export const categorySchema = z.enum([
  'food',
  'hall',
  'decor',
  'photography',
  'transport',
  'attire',
  'other',
]);
export const rsvpSchema = z.enum(['pending', 'accepted', 'declined', 'tentative']);
export const timezoneSchema = z
  .string()
  .max(100)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, 'Use an IANA time zone');
export const phoneSchema = z.string().regex(/^\+[1-9]\d{7,14}$/);
const text = (max: number) => z.string().trim().min(1).max(max);
const minor = z.number().int().min(0).max(2147483647);
const nonempty = (value: object) => Object.keys(value).length > 0;
export const paginationSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
    search: z.string().trim().max(120).default(''),
    sort: z.enum(['name', 'createdAt', 'startsAt', 'dueAt']).default('createdAt'),
    direction: z.enum(['asc', 'desc']).default('desc'),
    status: z.string().max(30).optional(),
  })
  .strict();
const weddingFields = z
  .object({
    name: text(160),
    weddingDate: z.iso.date(),
    timezone: timezoneSchema,
    currency: z.string().regex(/^[A-Z]{3}$/),
    totalBudgetMinor: minor,
  })
  .strict();
export const weddingCreateSchema = weddingFields.extend({
  timezone: timezoneSchema.default('Asia/Karachi'),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .default('PKR'),
  totalBudgetMinor: minor.default(0),
});
export const weddingPatchSchema = weddingFields
  .partial()
  .refine(nonempty, 'Provide at least one field');
const eventFields = z
  .object({
    name: text(160),
    type: z.enum(['mehndi', 'barat', 'walima', 'reception', 'other']),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }).nullable(),
    timezone: timezoneSchema,
    venue: z.string().trim().max(200),
    address: z.string().trim().max(500),
  })
  .strict();
export const eventCreateSchema = eventFields
  .extend({
    type: eventFields.shape.type.default('other'),
    endsAt: eventFields.shape.endsAt.default(null),
    timezone: timezoneSchema.default('Asia/Karachi'),
    venue: z.string().trim().max(200).default(''),
    address: z.string().trim().max(500).default(''),
  })
  .refine(
    (d) => !d.endsAt || Date.parse(d.endsAt) >= Date.parse(d.startsAt),
    'End must follow start',
  );
export const eventPatchSchema = eventFields
  .partial()
  .refine(nonempty, 'Provide at least one field');
const guestFields = z
  .object({
    name: text(120),
    phone: phoneSchema,
    partySize: z.number().int().min(1).max(20),
    rsvpStatus: rsvpSchema,
    consent: z.boolean(),
    consentSource: z.string().trim().min(1).max(200).nullable(),
  })
  .strict();
export const guestCreateSchema = guestFields
  .extend({
    partySize: guestFields.shape.partySize.default(1),
    rsvpStatus: rsvpSchema.default('pending'),
    consent: z.boolean().default(false),
    consentSource: guestFields.shape.consentSource.default(null),
  })
  .refine((d) => !d.consent || !!d.consentSource, 'Consent requires evidence');
export const guestPatchSchema = guestFields
  .partial()
  .refine(nonempty, 'Provide at least one field')
  .refine((d) => d.consent !== true || !!d.consentSource, 'Consent requires evidence');
const taskFields = z
  .object({
    title: text(200),
    eventId: uuidSchema.nullable(),
    assignedTo: uuidSchema.nullable(),
    status: z.enum(['todo', 'in_progress', 'done', 'blocked']),
    dueAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict();
export const taskCreateSchema = taskFields.extend({
  eventId: taskFields.shape.eventId.default(null),
  assignedTo: taskFields.shape.assignedTo.default(null),
  status: taskFields.shape.status.default('todo'),
  dueAt: taskFields.shape.dueAt.default(null),
});
export const taskPatchSchema = taskFields.partial().refine(nonempty, 'Provide at least one field');
const vendorFields = z
  .object({
    name: text(160),
    category: categorySchema,
    phone: phoneSchema.nullable(),
    email: emailSchema.nullable(),
    notes: z.string().trim().max(2000),
  })
  .strict();
export const vendorCreateSchema = vendorFields.extend({
  phone: vendorFields.shape.phone.default(null),
  email: vendorFields.shape.email.default(null),
  notes: z.string().trim().max(2000).default(''),
});
export const vendorPatchSchema = vendorFields
  .partial()
  .refine(nonempty, 'Provide at least one field');
export const eventGuestSchema = z.object({ rsvpStatus: rsvpSchema.default('pending') }).strict();
export const invitationSchema = z
  .object({ email: emailSchema, role: z.enum(['editor', 'viewer']) })
  .strict();
export const invitationAcceptSchema = z.object({ token: secretTokenSchema }).strict();

const expenseFields = z
  .object({
    eventId: uuidSchema,
    vendorId: uuidSchema.nullable(),
    description: text(240),
    amountMinor: z.number().int().min(1).max(2147483647),
    currency: z.string().regex(/^[A-Z]{3}$/),
    category: categorySchema,
    incurredOn: z.iso.date(),
  })
  .strict();
export const expenseCreateSchema = expenseFields.extend({
  vendorId: expenseFields.shape.vendorId.default(null),
  currency: expenseFields.shape.currency.optional(),
  incurredOn: expenseFields.shape.incurredOn.optional(),
});
export const expensePatchSchema = expenseFields
  .partial()
  .extend({ expectedRevision: z.number().int().min(1).max(2147483647).optional() })
  .refine(
    (value) => Object.keys(value).some((key) => key !== 'expectedRevision'),
    'Provide at least one expense field',
  );
export const expenseListSchema = paginationSchema.extend({
  sort: z.enum(['createdAt', 'description', 'amountMinor', 'incurredOn']).default('incurredOn'),
  eventId: uuidSchema.optional(),
  category: categorySchema.optional(),
  status: z.enum(['unpaid', 'partial', 'paid']).optional(),
});
export const paymentSchema = z
  .object({
    amountMinor: z.number().int().min(1).max(2147483647),
    paidAt: z.iso.datetime({ offset: true }).optional(),
    reference: z.string().trim().max(120).default(''),
  })
  .strict();
export const budgetSchema = z.object({ amountMinor: minor }).strict();
export const receiptMetadataSchema = z
  .object({
    filename: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9 ._-]*$/),
    mediaType: z.enum(['image/png', 'image/jpeg', 'application/pdf']),
  })
  .strict();

export const financePageSchema = paginationSchema.pick({ limit: true, offset: true });

export const chatRoomSchema = z.object({ weddingId: uuidSchema, eventId: uuidSchema }).strict();
export const chatBodySchema = z
  .string()
  .min(1)
  .max(4000)
  .transform((value) =>
    Array.from(value.normalize('NFC'))
      .filter((char) => {
        const code = char.charCodeAt(0);
        return code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 127);
      })
      .join('')
      .trim(),
  )
  .pipe(z.string().min(1).max(4000));
export const chatMessageSchema = chatRoomSchema.extend({
  clientMessageId: uuidSchema,
  body: chatBodySchema,
});
export const chatTypingSchema = chatRoomSchema.extend({ typing: z.boolean() });
export const chatHistorySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z
      .string()
      .regex(/^[A-Za-z0-9_-]+$/)
      .max(512)
      .optional(),
  })
  .strict();
export const chatCursorSchema = z.object({ id: uuidSchema, createdAt: z.iso.datetime() }).strict();

export const reminderCreateSchema = z
  .object({
    eventId: uuidSchema,
    scheduledAt: z.iso.datetime({ offset: true }).optional(),
    offsetMinutes: z.array(z.number().int().min(1).max(525600)).min(1).max(10).optional(),
  })
  .strict()
  .refine((d) => !(d.scheduledAt && d.offsetMinutes), 'Choose an absolute time or offsets');
export const reminderListSchema = paginationSchema.extend({
  sort: z.literal('createdAt').default('createdAt'),
  status: z.enum(['pending', 'processing', 'complete', 'cancelled', 'dead_letter']).optional(),
  eventId: uuidSchema.optional(),
});
export const notificationListSchema = paginationSchema.pick({ limit: true, offset: true }).extend({
  status: z
    .enum([
      'pending',
      'processing',
      'sent',
      'delivered',
      'read',
      'failed',
      'skipped',
      'dead_letter',
    ])
    .optional(),
});

export const reportCreateSchema = z
  .object({
    kind: z.enum(['budget', 'guests', 'event']),
    format: z.enum(['pdf', 'csv']),
    eventId: uuidSchema.nullable().default(null),
  })
  .strict();
export const reportListSchema = paginationSchema
  .pick({ limit: true, offset: true })
  .extend({ status: z.enum(['pending', 'processing', 'ready', 'failed']).optional() });
export const reportDownloadSchema = z
  .object({
    expires: z.string().regex(/^[0-9]{1,12}$/),
    signature: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

export const budgetBatchSchema = z
  .object({
    items: z
      .array(z.object({ category: categorySchema, amountMinor: minor }).strict())
      .min(1)
      .max(7),
  })
  .strict()
  .refine(
    (value) => new Set(value.items.map((item) => item.category)).size === value.items.length,
    'Each category may appear once',
  );

export const featureFlagNameSchema = z.enum(['expense_charts']);
export const featureFlagSchema = z.object({ enabled: z.boolean() }).strict();
export const featureFlagsSchema = z.object({ expenseCharts: z.boolean() }).strict();
export type FeatureFlags = z.infer<typeof featureFlagsSchema>;
