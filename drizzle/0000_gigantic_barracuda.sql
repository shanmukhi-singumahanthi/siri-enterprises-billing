CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"action" varchar(100) NOT NULL,
	"entity_type" varchar(60) NOT NULL,
	"entity_id" varchar(100),
	"details" jsonb,
	"ip_address" varchar(64),
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "company_settings" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_name" varchar(200) DEFAULT 'SIRI ENTERPRISES' NOT NULL,
	"tagline" varchar(200) DEFAULT 'House of Ortho Tools' NOT NULL,
	"partner_brand" varchar(200) DEFAULT 'HARDIK INTERNATIONAL PVT. LTD.' NOT NULL,
	"owner_name" varchar(200) DEFAULT 'MONAPATI Venkata Narsimha Rao' NOT NULL,
	"business_category" varchar(255) DEFAULT 'Orthopaedic Surgical Instruments and Implants Trading' NOT NULL,
	"address_line_1" text NOT NULL,
	"city" varchar(100) DEFAULT 'VIJAYAWADA' NOT NULL,
	"district" varchar(100) DEFAULT 'NTR DISTRICT' NOT NULL,
	"state" varchar(100) DEFAULT 'Andhra Pradesh' NOT NULL,
	"state_code" varchar(5) DEFAULT '37' NOT NULL,
	"pincode" varchar(10) DEFAULT '520011' NOT NULL,
	"country" varchar(60) DEFAULT 'INDIA' NOT NULL,
	"phone_primary" varchar(30) DEFAULT '+91 96187 04997' NOT NULL,
	"phone_secondary" varchar(30) DEFAULT '+91 83413 73777',
	"email_primary" varchar(255) DEFAULT 'Sirienterprises4997@gmail.com' NOT NULL,
	"email_secondary" varchar(255) DEFAULT 'ordersirienterprises4997@gmail.com',
	"gstin" varchar(15) DEFAULT '37BETPM3591J1ZP' NOT NULL,
	"msme_number" varchar(40) DEFAULT 'Udyam-AP-06-0021160' NOT NULL,
	"logo_url" text,
	"partner_logo_url" text,
	"bank_name" varchar(150),
	"bank_branch" varchar(150),
	"bank_account_number" varchar(50),
	"bank_ifsc" varchar(20),
	"bank_account_holder" varchar(200) DEFAULT 'SIRI ENTERPRISES',
	"upi_id" varchar(120),
	"invoice_prefix" varchar(20) DEFAULT 'SE' NOT NULL,
	"invoice_number_format" varchar(50) DEFAULT 'SE/{FY}/{SEQ}' NOT NULL,
	"next_invoice_sequence" integer DEFAULT 1 NOT NULL,
	"next_receipt_sequence" integer DEFAULT 1 NOT NULL,
	"default_payment_terms" varchar(100) DEFAULT '30 Days' NOT NULL,
	"default_gst_rate" numeric(5, 2) DEFAULT '5.00' NOT NULL,
	"default_low_stock_threshold" integer DEFAULT 10 NOT NULL,
	"invoice_declaration" text DEFAULT 'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.' NOT NULL,
	"invoice_terms" text DEFAULT '1. Goods once sold will not be taken back or exchanged.
2. All disputes are subject to Vijayawada jurisdiction only.' NOT NULL,
	"available_units" jsonb DEFAULT '["Nos","Pcs","Set","Box","Pair","Pack"]'::jsonb NOT NULL,
	"gst_rates" jsonb DEFAULT '[0,5,12,18,28]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_name" varchar(200) NOT NULL,
	"hospital_name" varchar(200),
	"doctor_name" varchar(150),
	"contact_person" varchar(150),
	"mobile_number" varchar(30),
	"email" varchar(255),
	"billing_address" text,
	"shipping_address" text,
	"gstin" varchar(15),
	"state" varchar(100) DEFAULT 'Andhra Pradesh' NOT NULL,
	"state_code" varchar(5) DEFAULT '37' NOT NULL,
	"opening_balance" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"outstanding_balance" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"expense_date" date NOT NULL,
	"category" varchar(100) NOT NULL,
	"description" text,
	"amount" numeric(14, 2) NOT NULL,
	"payment_method" varchar(30) DEFAULT 'CASH',
	"reference_number" varchar(100),
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expenses_amount_positive" CHECK ("expenses"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "invoice_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"serial_number" integer NOT NULL,
	"product_id" uuid,
	"batch_id" uuid,
	"product_name" varchar(255) NOT NULL,
	"description" text,
	"hsn_sac_code" varchar(20) NOT NULL,
	"part_number" varchar(100),
	"product_size" varchar(80),
	"batch_number" varchar(100),
	"unit" varchar(30) DEFAULT 'Nos' NOT NULL,
	"quantity" integer NOT NULL,
	"rate" numeric(12, 2) NOT NULL,
	"purchase_cost_snapshot" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"discount_percent" numeric(5, 2) DEFAULT '0.00' NOT NULL,
	"discount_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"taxable_amount" numeric(14, 2) NOT NULL,
	"gst_rate" numeric(5, 2) NOT NULL,
	"cgst_rate" numeric(5, 2) DEFAULT '0.00' NOT NULL,
	"cgst_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"sgst_rate" numeric(5, 2) DEFAULT '0.00' NOT NULL,
	"sgst_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"igst_rate" numeric(5, 2) DEFAULT '0.00' NOT NULL,
	"igst_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"total_amount" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_items_qty_positive" CHECK ("invoice_items"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_number" varchar(60) NOT NULL,
	"invoice_type" varchar(20) DEFAULT 'TAX_INVOICE' NOT NULL,
	"reference_invoice_id" uuid,
	"status" varchar(20) DEFAULT 'DRAFT' NOT NULL,
	"payment_status" varchar(20) DEFAULT 'UNPAID' NOT NULL,
	"invoice_date" date NOT NULL,
	"due_date" date,
	"delivery_note_number" varchar(80),
	"reference_number" varchar(80),
	"reference_date" date,
	"buyers_order_number" varchar(80),
	"buyers_order_date" date,
	"dispatch_doc_number" varchar(80),
	"dispatch_through" varchar(120),
	"destination" varchar(150),
	"terms_of_delivery" varchar(255),
	"payment_terms" varchar(120),
	"customer_id" uuid,
	"buyer_name" varchar(200) NOT NULL,
	"hospital_name" varchar(200),
	"doctor_name" varchar(150),
	"buyer_phone" varchar(30),
	"buyer_email" varchar(255),
	"buyer_gstin" varchar(15),
	"billing_address" text,
	"shipping_address" text,
	"place_of_supply_state" varchar(100) DEFAULT 'Andhra Pradesh' NOT NULL,
	"place_of_supply_state_code" varchar(5) DEFAULT '37' NOT NULL,
	"tax_type" varchar(20) DEFAULT 'INTRA_STATE' NOT NULL,
	"subtotal" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"total_discount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"taxable_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"cgst_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"sgst_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"igst_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"total_tax" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"round_off" numeric(8, 2) DEFAULT '0.00' NOT NULL,
	"grand_total" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"paid_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"balance_due" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"amount_in_words" text,
	"notes" text,
	"finalized_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancellation_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_grand_total_non_negative" CHECK ("invoices"."grand_total" >= 0),
	CONSTRAINT "invoices_paid_amount_non_negative" CHECK ("invoices"."paid_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "password_reset_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"ip_address" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"allocated_amount" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_allocations_amount_positive" CHECK ("payment_allocations"."allocated_amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_number" varchar(60) NOT NULL,
	"customer_id" uuid NOT NULL,
	"payment_date" date NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"unallocated_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"payment_method" varchar(30) NOT NULL,
	"reference_number" varchar(120),
	"remarks" text,
	"status" varchar(20) DEFAULT 'COMPLETED' NOT NULL,
	"idempotency_key" varchar(100),
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_amount_positive" CHECK ("payments"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "product_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"batch_number" varchar(100) NOT NULL,
	"supplier_id" uuid,
	"purchase_price" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"selling_price" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"opening_quantity" integer DEFAULT 0 NOT NULL,
	"current_quantity" integer DEFAULT 0 NOT NULL,
	"manufacturing_date" date,
	"expiry_date" date,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(255) NOT NULL,
	"category_id" uuid,
	"description" text,
	"hsn_sac_code" varchar(20) NOT NULL,
	"part_number" varchar(100) NOT NULL,
	"product_size" varchar(80),
	"diameter" varchar(40),
	"length" varchar(40),
	"material" varchar(80),
	"unit" varchar(30) DEFAULT 'Nos' NOT NULL,
	"purchase_price" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"selling_price" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"gst_rate" numeric(5, 2) DEFAULT '5.00' NOT NULL,
	"opening_stock" integer DEFAULT 0 NOT NULL,
	"current_stock" integer DEFAULT 0 NOT NULL,
	"minimum_stock_level" integer DEFAULT 5 NOT NULL,
	"default_supplier_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"batch_id" uuid,
	"batch_number" varchar(100) NOT NULL,
	"expiry_date" date,
	"quantity" integer NOT NULL,
	"purchase_price" numeric(12, 2) NOT NULL,
	"gst_rate" numeric(5, 2) NOT NULL,
	"taxable_amount" numeric(14, 2) NOT NULL,
	"tax_amount" numeric(14, 2) NOT NULL,
	"total_amount" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_items_qty_positive" CHECK ("purchase_items"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "purchases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_invoice_number" varchar(80) NOT NULL,
	"supplier_id" uuid NOT NULL,
	"purchase_date" date NOT NULL,
	"status" varchar(20) DEFAULT 'CONFIRMED' NOT NULL,
	"payment_status" varchar(20) DEFAULT 'UNPAID' NOT NULL,
	"tax_type" varchar(20) DEFAULT 'INTRA_STATE' NOT NULL,
	"subtotal" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"taxable_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"cgst_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"sgst_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"igst_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"total_tax" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"grand_total" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"paid_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
	"invoice_pdf_url" text,
	"invoice_pdf_name" varchar(255),
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"batch_id" uuid,
	"movement_type" varchar(30) NOT NULL,
	"quantity_change" integer NOT NULL,
	"previous_stock" integer NOT NULL,
	"new_stock" integer NOT NULL,
	"reference_type" varchar(30),
	"reference_id" uuid,
	"reason" text NOT NULL,
	"allow_negative_override" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(200) NOT NULL,
	"contact_person" varchar(150),
	"phone" varchar(30),
	"email" varchar(255),
	"address" text,
	"state" varchar(100) DEFAULT 'Andhra Pradesh',
	"state_code" varchar(5) DEFAULT '37',
	"gstin" varchar(15),
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"full_name" varchar(150) DEFAULT 'MONAPATI Venkata Narsimha Rao' NOT NULL,
	"email" varchar(255) NOT NULL,
	"password_hash" text NOT NULL,
	"role" varchar(20) DEFAULT 'OWNER' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp with time zone,
	"password_changed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_batch_id_product_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."product_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_batches" ADD CONSTRAINT "product_batches_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_batches" ADD CONSTRAINT "product_batches_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_product_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."product_categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_default_supplier_id_suppliers_id_fk" FOREIGN KEY ("default_supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_purchase_id_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."purchases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_batch_id_product_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."product_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_batch_id_product_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."product_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_entity_idx" ON "audit_logs" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_logs_action_idx" ON "audit_logs" USING btree ("action");--> statement-breakpoint
CREATE INDEX "customers_name_idx" ON "customers" USING btree ("customer_name");--> statement-breakpoint
CREATE INDEX "customers_hospital_idx" ON "customers" USING btree ("hospital_name");--> statement-breakpoint
CREATE INDEX "customers_mobile_idx" ON "customers" USING btree ("mobile_number");--> statement-breakpoint
CREATE INDEX "customers_gstin_idx" ON "customers" USING btree ("gstin");--> statement-breakpoint
CREATE INDEX "expenses_date_idx" ON "expenses" USING btree ("expense_date");--> statement-breakpoint
CREATE INDEX "invoice_items_invoice_idx" ON "invoice_items" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "invoice_items_product_idx" ON "invoice_items" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_number_unique_idx" ON "invoices" USING btree ("invoice_number");--> statement-breakpoint
CREATE INDEX "invoices_date_idx" ON "invoices" USING btree ("invoice_date");--> statement-breakpoint
CREATE INDEX "invoices_customer_idx" ON "invoices" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "invoices_status_idx" ON "invoices" USING btree ("status");--> statement-breakpoint
CREATE INDEX "invoices_payment_status_idx" ON "invoices" USING btree ("payment_status");--> statement-breakpoint
CREATE UNIQUE INDEX "password_reset_tokens_hash_idx" ON "password_reset_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "password_reset_tokens_user_idx" ON "password_reset_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_allocations_payment_invoice_unique_idx" ON "payment_allocations" USING btree ("payment_id","invoice_id");--> statement-breakpoint
CREATE INDEX "payment_allocations_invoice_idx" ON "payment_allocations" USING btree ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_receipt_number_unique_idx" ON "payments" USING btree ("receipt_number");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_idempotency_key_unique_idx" ON "payments" USING btree ("idempotency_key") WHERE "payments"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "payments_customer_idx" ON "payments" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "payments_date_idx" ON "payments" USING btree ("payment_date");--> statement-breakpoint
CREATE UNIQUE INDEX "product_batches_product_batch_unique_idx" ON "product_batches" USING btree ("product_id","batch_number");--> statement-breakpoint
CREATE INDEX "product_batches_batch_number_idx" ON "product_batches" USING btree ("batch_number");--> statement-breakpoint
CREATE INDEX "product_batches_expiry_idx" ON "product_batches" USING btree ("expiry_date");--> statement-breakpoint
CREATE UNIQUE INDEX "product_categories_name_idx" ON "product_categories" USING btree ("name");--> statement-breakpoint
CREATE INDEX "products_name_idx" ON "products" USING btree ("name");--> statement-breakpoint
CREATE INDEX "products_part_number_idx" ON "products" USING btree ("part_number");--> statement-breakpoint
CREATE INDEX "products_category_idx" ON "products" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "products_stock_idx" ON "products" USING btree ("current_stock");--> statement-breakpoint
CREATE UNIQUE INDEX "products_part_size_unique_idx" ON "products" USING btree ("part_number",COALESCE("product_size", ''));--> statement-breakpoint
CREATE INDEX "purchase_items_purchase_idx" ON "purchase_items" USING btree ("purchase_id");--> statement-breakpoint
CREATE INDEX "purchase_items_product_idx" ON "purchase_items" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchases_supplier_invoice_unique_idx" ON "purchases" USING btree ("supplier_id","purchase_invoice_number");--> statement-breakpoint
CREATE INDEX "purchases_date_idx" ON "purchases" USING btree ("purchase_date");--> statement-breakpoint
CREATE INDEX "purchases_supplier_idx" ON "purchases" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "stock_movements_product_idx" ON "stock_movements" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "stock_movements_batch_idx" ON "stock_movements" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "stock_movements_created_at_idx" ON "stock_movements" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "stock_movements_type_idx" ON "stock_movements" USING btree ("movement_type");--> statement-breakpoint
CREATE INDEX "suppliers_name_idx" ON "suppliers" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_unique_idx" ON "users" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "users_single_owner_idx" ON "users" USING btree ("role") WHERE "users"."role" = 'OWNER';