import { z } from 'zod';
import * as schemas from '@wedding-planner/shared';

const inputs = {
  FeatureFlag: schemas.featureFlagSchema,
  ReportCreate: schemas.reportCreateSchema,
  ReportList: schemas.reportListSchema,
  ReportDownload: schemas.reportDownloadSchema,
  ReminderCreate: schemas.reminderCreateSchema,
  ReminderList: schemas.reminderListSchema,
  NotificationList: schemas.notificationListSchema,
  ChatRoom: schemas.chatRoomSchema,
  ChatMessage: schemas.chatMessageSchema,
  ChatTyping: schemas.chatTypingSchema,
  ChatHistory: schemas.chatHistorySchema,
  ExpenseList: schemas.expenseListSchema,
  ExpenseCreate: schemas.expenseCreateSchema,
  ExpensePatch: schemas.expensePatchSchema,
  Payment: schemas.paymentSchema,
  Budget: schemas.budgetSchema,
  BudgetBatch: schemas.budgetBatchSchema,
  ReceiptMetadata: schemas.receiptMetadataSchema,
  Signup: schemas.signupSchema,
  Login: schemas.loginSchema,
  Verification: schemas.verificationSchema,
  ResendVerification: schemas.resendVerificationSchema,
  WeddingCreate: schemas.weddingCreateSchema,
  WeddingPatch: schemas.weddingPatchSchema,
  EventCreate: schemas.eventCreateSchema,
  EventPatch: schemas.eventPatchSchema,
  GuestCreate: schemas.guestCreateSchema,
  GuestPatch: schemas.guestPatchSchema,
  TaskCreate: schemas.taskCreateSchema,
  TaskPatch: schemas.taskPatchSchema,
  VendorCreate: schemas.vendorCreateSchema,
  VendorPatch: schemas.vendorPatchSchema,
  EventGuest: schemas.eventGuestSchema,
  Invitation: schemas.invitationSchema,
  InvitationAccept: schemas.invitationAcceptSchema,
  MemberRole: schemas.memberRoleSchema,
  Empty: schemas.emptyBodySchema,
};
type Operation = Record<string, unknown>;
const paths: Record<string, Record<string, Operation>> = {};
const ref = (name: string) => ({ $ref: '#/components/schemas/' + name });
const response = (description: string) => ({ description });
function operation(
  method: string,
  path: string,
  summary: string,
  body?: string,
  options: {
    public?: boolean;
    status?: number;
    list?: boolean;
    csrf?: boolean;
    owner?: boolean;
  } = {},
) {
  const parameters: unknown[] = [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({
    name: m[1],
    in: 'path',
    required: true,
    schema: { type: 'string', format: 'uuid' },
  }));
  if (options.list)
    for (const [name, property] of Object.entries(
      z.toJSONSchema(schemas.paginationSchema, { io: 'input' }).properties ?? {},
    ))
      parameters.push({ name, in: 'query', schema: property });
  if (options.csrf)
    parameters.push({
      name: 'X-CSRF-Token',
      in: 'header',
      required: true,
      schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
    });
  const op: Operation = {
    summary,
    description: options.owner ? 'Requires owner membership.' : undefined,
    security: options.public ? [] : [{ bearerAuth: [] }],
    parameters,
    responses: {
      [String(options.status ?? 200)]: response('Success'),
      '400': response('Validation failed'),
      '401': response('Authentication required'),
      '403': response('Insufficient role, unverified email or invalid CSRF'),
      '404': response('Record unavailable or not a member'),
      '409': response('Integrity conflict'),
      '429': response('Request or account limit'),
    },
  };
  if (body)
    op.requestBody = { required: true, content: { 'application/json': { schema: ref(body) } } };
  if (options.csrf) op.security = [{ refreshCookie: [] }];
  (paths[path] ??= {})[method] = op;
}
operation('post', '/auth/signup', 'Register and queue verification email', 'Signup', {
  public: true,
  status: 202,
});
operation('post', '/auth/login', 'Create an authenticated session', 'Login', { public: true });
operation('post', '/auth/verify-email', 'Consume a verification proof', 'Verification', {
  public: true,
});
operation(
  'post',
  '/auth/resend-verification',
  'Request another verification proof',
  'ResendVerification',
  { public: true, status: 202 },
);
operation('post', '/auth/refresh', 'Rotate refresh and CSRF credentials', 'Empty', { csrf: true });
operation('post', '/auth/logout', 'Revoke the session family', 'Empty', {
  csrf: true,
  status: 204,
});
operation('get', '/auth/me', 'Read the signed-in profile');
operation('get', '/weddings', 'List current memberships', undefined, { list: true });
operation('post', '/weddings', 'Create wedding and owner membership', 'WeddingCreate', {
  status: 201,
});
operation('get', '/weddings/{weddingId}', 'Read a wedding');
operation('get', '/weddings/{weddingId}/flags', 'Read wedding presentation flags');
operation(
  'put',
  '/weddings/{weddingId}/flags/expense_charts',
  'Set expense chart visibility',
  'FeatureFlag',
  { owner: true },
);
operation('patch', '/weddings/{weddingId}', 'Update a wedding (editor or owner)', 'WeddingPatch');
operation('delete', '/weddings/{weddingId}', 'Delete a wedding and its records', undefined, {
  status: 204,
  owner: true,
});
for (const [collection, name] of [
  ['events', 'Event'],
  ['guests', 'Guest'],
  ['tasks', 'Task'],
  ['vendors', 'Vendor'],
]) {
  const path = '/weddings/{weddingId}/' + collection;
  operation('get', path, 'List ' + collection, undefined, { list: true });
  operation('post', path, 'Create ' + name + ' (editor or owner)', name + 'Create', {
    status: 201,
  });
  operation('get', path + '/{id}', 'Read ' + name);
  operation('patch', path + '/{id}', 'Update ' + name + ' (editor or owner)', name + 'Patch');
  operation('delete', path + '/{id}', 'Delete ' + name + ' (editor or owner)', undefined, {
    status: 204,
  });
}
operation('get', '/weddings/{weddingId}/access', 'Read current wedding role');
operation('get', '/weddings/{weddingId}/members', 'List wedding members', undefined, {
  list: true,
});
operation('patch', '/weddings/{weddingId}/members/{userId}', 'Change member role', 'MemberRole', {
  owner: true,
});
operation(
  'delete',
  '/weddings/{weddingId}/members/{userId}',
  'Remove member; preserve the last owner',
  undefined,
  { owner: true, status: 204 },
);
operation(
  'get',
  '/weddings/{weddingId}/events/{eventId}/guests',
  'List assigned guests',
  undefined,
  { list: true },
);
operation(
  'put',
  '/weddings/{weddingId}/events/{eventId}/guests/{guestId}',
  'Assign guest or change event RSVP',
  'EventGuest',
);
operation(
  'delete',
  '/weddings/{weddingId}/events/{eventId}/guests/{guestId}',
  'Unassign guest',
  undefined,
  { status: 204 },
);
operation('get', '/weddings/{weddingId}/invitations', 'List invitations', undefined, {
  owner: true,
  list: true,
});
operation(
  'post',
  '/weddings/{weddingId}/invitations',
  'Create a seven-day, recipient-bound share link',
  'Invitation',
  { owner: true, status: 201 },
);
operation(
  'delete',
  '/weddings/{weddingId}/invitations/{id}',
  'Revoke pending invitation',
  undefined,
  { owner: true, status: 204 },
);
operation(
  'post',
  '/invitations/accept',
  'Accept link with the matching verified account',
  'InvitationAccept',
);

operation(
  'get',
  '/weddings/{weddingId}/expenses',
  'List expenses; sort by incurredOn, createdAt, description or amountMinor; filter by category, eventId and payment status',
);
operation(
  'post',
  '/weddings/{weddingId}/expenses',
  'Create an integer-minor-unit expense',
  'ExpenseCreate',
  { status: 201 },
);
operation('get', '/weddings/{weddingId}/expenses/{id}', 'Read expense with derived payment status');
operation(
  'patch',
  '/weddings/{weddingId}/expenses/{id}',
  'Update expense (editor or owner)',
  'ExpensePatch',
);
operation(
  'delete',
  '/weddings/{weddingId}/expenses/{id}',
  'Delete expense and payments',
  undefined,
  { status: 204 },
);
operation('get', '/weddings/{weddingId}/expenses/{id}/payments', 'List payments');
operation(
  'post',
  '/weddings/{weddingId}/expenses/{id}/payments',
  'Record payment within expense total',
  'Payment',
  { status: 201 },
);
operation(
  'delete',
  '/weddings/{weddingId}/expenses/{id}/payments/{paymentId}',
  'Remove payment',
  undefined,
  { status: 204 },
);
operation('get', '/weddings/{weddingId}/budgets', 'List category budgets');
operation('put', '/weddings/{weddingId}/budgets', 'Atomically set category budgets', 'BudgetBatch');
operation('put', '/weddings/{weddingId}/budgets/{category}', 'Set category budget', 'Budget');
paths['/weddings/{weddingId}/budgets/{category}']!.put!.parameters = [
  { name: 'weddingId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
  { name: 'category', in: 'path', required: true, schema: z.toJSONSchema(schemas.categorySchema) },
];
operation(
  'get',
  '/weddings/{weddingId}/financial-summary',
  'Read budget, commitments, payments, category totals and daily timeline',
);
operation(
  'get',
  '/weddings/{weddingId}/expenses/export.csv',
  'Download formula-safe CSV (up to 10000 rows)',
);
operation(
  'post',
  '/weddings/{weddingId}/expenses/import.csv',
  'Atomic CSV import; UTF-8, 256 KiB, 500 rows',
  undefined,
  { status: 201 },
);
paths['/weddings/{weddingId}/expenses/import.csv']!.post!.requestBody = {
  required: true,
  content: { 'text/csv': { schema: { type: 'string' } } },
};
operation('get', '/weddings/{weddingId}/expenses/{id}/receipts', 'List receipt metadata');
operation(
  'post',
  '/weddings/{weddingId}/expenses/{id}/receipts',
  'Upload JPEG, PNG or PDF; 5 MiB maximum; X-Filename required',
  undefined,
  { status: 201 },
);
paths['/weddings/{weddingId}/expenses/{id}/receipts']!.post!.requestBody = {
  required: true,
  content: Object.fromEntries(
    ['image/png', 'image/jpeg', 'application/pdf'].map((type) => [
      type,
      { schema: { type: 'string', format: 'binary' } },
    ]),
  ),
};
operation(
  'get',
  '/weddings/{weddingId}/expenses/{id}/receipts/{receiptId}',
  'Download receipt as a private attachment',
);
operation(
  'delete',
  '/weddings/{weddingId}/expenses/{id}/receipts/{receiptId}',
  'Delete receipt',
  undefined,
  { status: 204 },
);

paths['/weddings/{weddingId}/expenses']!.get!.parameters = [
  { name: 'weddingId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
  ...Object.entries(
    z.toJSONSchema(schemas.expenseListSchema, { io: 'input' }).properties ?? {},
  ).map(([name, schema]) => ({ name, in: 'query', schema })),
];
for (const path of [
  '/weddings/{weddingId}/expenses/{id}/payments',
  '/weddings/{weddingId}/expenses/{id}/receipts',
]) {
  const op = paths[path]!.get!;
  op.parameters = [
    ...(op.parameters as unknown[]),
    ...Object.entries(
      z.toJSONSchema(schemas.financePageSchema, { io: 'input' }).properties ?? {},
    ).map(([name, schema]) => ({ name, in: 'query', schema })),
  ];
}
const upload = paths['/weddings/{weddingId}/expenses/{id}/receipts']!.post!;
upload.parameters = [
  ...(upload.parameters as unknown[]),
  { name: 'X-Filename', in: 'header', required: true, schema: { type: 'string', maxLength: 120 } },
];

operation(
  'get',
  '/weddings/{weddingId}/events/{eventId}/messages',
  'Read persisted event chat; limit 1–100 and opaque cursor for older messages',
);
paths['/weddings/{weddingId}/events/{eventId}/messages']!.get!.parameters = [
  ...(paths['/weddings/{weddingId}/events/{eventId}/messages']!.get!.parameters as unknown[]),
  ...Object.entries(
    z.toJSONSchema(schemas.chatHistorySchema, { io: 'input' }).properties ?? {},
  ).map(([name, schema]) => ({ name, in: 'query', schema })),
];

operation(
  'get',
  '/weddings/{weddingId}/events/{eventId}/reminder-preview',
  'Preview the reminder template and eligible consent count (editor or owner)',
);
operation('get', '/weddings/{weddingId}/reminders', 'List scheduled reminders');
operation(
  'post',
  '/weddings/{weddingId}/reminders',
  'Schedule reminder times or offsets before event; mock by default',
  'ReminderCreate',
  { status: 201 },
);
operation('delete', '/weddings/{weddingId}/reminders/{id}', 'Cancel pending reminder', undefined, {
  status: 204,
});
operation(
  'get',
  '/weddings/{weddingId}/reminders/{id}/deliveries',
  'Read per-guest delivery and retry status',
);

operation('get', '/weddings/{weddingId}/reports', 'List your queued reports');
operation(
  'post',
  '/weddings/{weddingId}/reports',
  'Queue encrypted PDF or CSV report',
  'ReportCreate',
  { status: 202 },
);
operation(
  'get',
  '/weddings/{weddingId}/reports/{id}',
  'Read status and generate a five-minute download link',
);
operation(
  'get',
  '/weddings/{weddingId}/reports/{id}/download',
  'Download with signature, expiry and current Bearer membership',
);
paths['/weddings/{weddingId}/reports/{id}/download']!.get!.parameters = [
  ...(paths['/weddings/{weddingId}/reports/{id}/download']!.get!.parameters as unknown[]),
  ...Object.entries(
    z.toJSONSchema(schemas.reportDownloadSchema, { io: 'input' }).properties ?? {},
  ).map(([name, schema]) => ({ name, in: 'query', required: true, schema })),
];
operation(
  'get',
  '/weddings/{weddingId}/dashboard',
  'Read complete wedding counts, RSVP totals and upcoming events/tasks',
);
export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'Wedding Planner API',
    version: '0.1.0',
    description:
      'Inputs generated from shared Zod schemas. Dates use ISO 8601, event timestamps require an explicit offset, and timezone must be an IANA zone. Refinements including end/start order, evidence of consent and nonempty patches are enforced by the API. Pagination returns items, total, limit and offset. Unsupported collection sorts/filters return 400.',
  },
  servers: [{ url: '/api' }],
  paths,
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      refreshCookie: { type: 'apiKey', in: 'cookie', name: '__Host-wp_refresh' },
    },
    schemas: Object.fromEntries(
      Object.entries(inputs).map(([name, schema]) => [
        name,
        z.toJSONSchema(schema, { io: 'input' }),
      ]),
    ),
  },
};
