export type AuthorizedRole = 'ADMIN' | 'OWNER';

export interface OwnerUser {
  id: string;
  fullName: string;
  email: string;
  role: AuthorizedRole;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
  createdAt: string;
}

export type AuthorizedUser = OwnerUser;

export interface AuthStatusResponse {
  ownerConfigured: boolean;
  authenticated: boolean;
  user: OwnerUser | null;
  companyName: string;
  tagline: string;
  logoUrl: string | null;
}

export interface IndianState {
  name: string;
  code: string;
}

export const INDIAN_STATES: IndianState[] = [
  { code: '01', name: 'Jammu & Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra & Nagar Haveli and Daman & Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman & Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
];

export const SIRI_COMPANY_DEFAULTS = {
  companyName: 'SIRI ENTERPRISES',
  tagline: 'House of Ortho Tools',
  partnerBrand: 'HARDIK INTERNATIONAL PVT. LTD.',
  ownerName: 'MONAPATI Venkata Narsimha Rao',
  businessCategory: 'Orthopaedic Surgical Instruments and Implants Trading',
  addressLine1:
    'D. NO. 23-2-19/4, ASST NO. 1073052776, SECOND FLOOR, EAST SIDE PORTION, UPSTAIRS OF CATHOLIC SYRIAN BANK, BESIDE SUN MARUTHI BP PETROL BUNK, BHAGATSINGH ROAD, LAXMI NAGAR, SATYANARAYANAPURAM',
  city: 'VIJAYAWADA',
  district: 'NTR DISTRICT',
  state: 'Andhra Pradesh',
  stateCode: '37',
  pincode: '520011',
  country: 'INDIA',
  phonePrimary: '+91 96187 04997',
  phoneSecondary: '+91 83413 73777',
  emailPrimary: 'Sirienterprises4997@gmail.com',
  emailSecondary: 'ordersirienterprises4997@gmail.com',
  gstin: '37BETPM3591J1ZP',
  msmeNumber: 'Udyam-AP-06-0021160',
  invoicePrefix: 'SE',
  invoiceNumberFormat: 'SE/{FY}/{SEQ}',
  defaultPaymentTerms: '30 Days',
  defaultGstRate: '5.00',
  defaultLowStockThreshold: 10,
  invoiceDeclaration:
    'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.',
  invoiceTerms:
    '1. Goods once sold will not be taken back or exchanged.\n2. All disputes are subject to Vijayawada jurisdiction only.\n3. Interest @ 18% p.a. will be charged on overdue bills.',
  availableUnits: ['Nos', 'Pcs', 'Set', 'Box', 'Pair', 'Pack'],
  gstRates: [0, 5, 12, 18, 28],
} as const;
