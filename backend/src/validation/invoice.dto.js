const { default: zod } = require("zod");

const itemSchema = zod.object({
  name: zod.string().trim().nonempty("Item name is required!"),
  quantity: zod.number().int().min(1, "Quantity must be at least 1!"),
  unitPrice: zod.number().min(0, "Unit price cannot be negative!"),
});

const createInvoiceSchema = zod.object({
  customerName: zod.string("Customer name is required!").trim().nonempty("Customer name is required!"),
  customerPhone: zod
    .string("Customer phone is required!")
    .trim()
    .nonempty("Customer phone is required!")
    .refine((v) => v.split(/[,\s]+/).filter(Boolean).every((p) => /^\d{11}$/.test(p)), "Each phone number must be exactly 11 digits!"),
  customerEmail: zod.string().trim().email().optional().or(zod.literal("")),
  customerAddress: zod.string("Customer address is required!").trim().nonempty("Customer address is required!"),
  items: zod
    .array(itemSchema)
    .min(1, "At least one item is required!"),
  discountType: zod.enum(["flat", "percentage"]).optional(),
  discount: zod.number().min(0).optional(),
  tax: zod.number().min(0).optional(),
  notes: zod.string().trim().optional(),
  status: zod.enum(["draft", "issued", "paid", "void", "printed"]).optional(),
  date: zod.string().optional(),
});

// edit: same rules, but only for fields that are sent
const updateInvoiceSchema = createInvoiceSchema.partial();

const updateInvoiceStatusSchema = zod.object({
  status: zod.enum(["draft", "issued", "paid", "void", "printed"]),
});

module.exports = {
  createInvoiceSchema,
  updateInvoiceSchema,
  updateInvoiceStatusSchema,
};
