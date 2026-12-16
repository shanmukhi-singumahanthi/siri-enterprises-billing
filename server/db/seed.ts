import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { getDb, closeDb } from './index.js';
import { companySettings, productCategories, users } from './schema.js';
import { env } from '../config/env.js';
import { hashPassword } from '../utils/crypto.js';
import { SIRI_COMPANY_DEFAULTS } from '../../shared/types.js';

const DEFAULT_ORTHO_CATEGORIES = [
  {
    name: 'Bone Screws',
    description: 'DHS/DCS lag screws, cortex screws, locking compression & cancellous screws',
  },
  {
    name: 'Bone Plates',
    description: 'LCP, DCP, reconstruction, anatomical and distal radius/tibia plates',
  },
  {
    name: 'Intramedullary Nails',
    description: 'PFN, tibia, femur, humerus interlocking nails and end caps',
  },
  {
    name: 'Pins & Wires',
    description: 'Steinmann pins, K-wires, Schanz screws, cerclage wires',
  },
  {
    name: 'External Fixators',
    description: 'Tubular rods, clamps, Ilizarov rings and distractor components',
  },
  {
    name: 'Surgical Instruments',
    description: 'Drill bits, taps, screwdrivers, depth gauges, retractors and forceps',
  },
  {
    name: 'Spine & Joint Implants',
    description: 'Pedicle screws, rods, cages, Austin Moore & bipolar prostheses',
  },
];

async function seed() {
  const db = getDb();

  console.log('Seeding SIRI ENTERPRISES database...');

  // 1. Seed company_settings if missing
  const existingSettings = await db.select().from(companySettings).limit(1);
  if (existingSettings.length === 0) {
    await db.insert(companySettings).values({
      companyName: SIRI_COMPANY_DEFAULTS.companyName,
      tagline: SIRI_COMPANY_DEFAULTS.tagline,
      partnerBrand: SIRI_COMPANY_DEFAULTS.partnerBrand,
      ownerName: SIRI_COMPANY_DEFAULTS.ownerName,
      businessCategory: SIRI_COMPANY_DEFAULTS.businessCategory,
      addressLine1: SIRI_COMPANY_DEFAULTS.addressLine1,
      city: SIRI_COMPANY_DEFAULTS.city,
      district: SIRI_COMPANY_DEFAULTS.district,
      state: SIRI_COMPANY_DEFAULTS.state,
      stateCode: SIRI_COMPANY_DEFAULTS.stateCode,
      pincode: SIRI_COMPANY_DEFAULTS.pincode,
      country: SIRI_COMPANY_DEFAULTS.country,
      phonePrimary: SIRI_COMPANY_DEFAULTS.phonePrimary,
      phoneSecondary: SIRI_COMPANY_DEFAULTS.phoneSecondary,
      emailPrimary: SIRI_COMPANY_DEFAULTS.emailPrimary,
      emailSecondary: SIRI_COMPANY_DEFAULTS.emailSecondary,
      gstin: SIRI_COMPANY_DEFAULTS.gstin,
      msmeNumber: SIRI_COMPANY_DEFAULTS.msmeNumber,
      invoicePrefix: SIRI_COMPANY_DEFAULTS.invoicePrefix,
      invoiceNumberFormat: SIRI_COMPANY_DEFAULTS.invoiceNumberFormat,
      defaultPaymentTerms: SIRI_COMPANY_DEFAULTS.defaultPaymentTerms,
      defaultGstRate: SIRI_COMPANY_DEFAULTS.defaultGstRate,
      defaultLowStockThreshold: SIRI_COMPANY_DEFAULTS.defaultLowStockThreshold,
      invoiceDeclaration: SIRI_COMPANY_DEFAULTS.invoiceDeclaration,
      invoiceTerms: SIRI_COMPANY_DEFAULTS.invoiceTerms,
      availableUnits: [...SIRI_COMPANY_DEFAULTS.availableUnits],
      gstRates: [...SIRI_COMPANY_DEFAULTS.gstRates],
    });
    console.log('✓ Inserted SIRI ENTERPRISES company settings.');
  } else {
    console.log('• Company settings already exist, skipping.');
  }

  // 2. Seed initial orthopaedic product categories (idempotent)
  for (const cat of DEFAULT_ORTHO_CATEGORIES) {
    await db
      .insert(productCategories)
      .values(cat)
      .onConflictDoNothing({ target: productCategories.name });
  }
  console.log('✓ Ensured default orthopaedic product categories.');

  // 3. Seed Single Owner account if none exists and OWNER_INITIAL_PASSWORD is provided
  const existingOwners = await db
    .select()
    .from(users)
    .where(eq(users.role, 'OWNER'))
    .limit(1);

  if (existingOwners.length === 0) {
    if (env.OWNER_INITIAL_PASSWORD && env.OWNER_INITIAL_PASSWORD.length >= 8) {
      const passwordHash = await hashPassword(env.OWNER_INITIAL_PASSWORD);
      await db.insert(users).values({
        fullName: env.OWNER_NAME,
        email: env.OWNER_EMAIL.trim().toLowerCase(),
        passwordHash,
        role: 'OWNER',
        isActive: true,
      });
      console.log(`✓ Created single Owner account for ${env.OWNER_EMAIL}.`);
    } else {
      console.log(
        '• No Owner account exists yet and OWNER_INITIAL_PASSWORD is not set. You can complete first-time owner setup in the web UI at /setup.'
      );
    }
  } else {
    console.log(`• Single Owner account already exists (${existingOwners[0].email}), skipping.`);
  }

  console.log('Database seed complete.');
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
