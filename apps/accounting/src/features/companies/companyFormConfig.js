export const ENTITY_TYPES = ['Proprietorship', 'Partnership', 'Pvt Ltd', 'Ltd', 'LLP'];
/*
 * Broad enough that most businesses find themselves, short enough to read.
 * Three was not a list, it was a guess — a logistics company, a hospital and a
 * software firm all had to call themselves "Services".
 */
export const INDUSTRIES = [
  'Retail',
  'Wholesale & Distribution',
  'Manufacturing',
  'Construction & Real Estate',
  'Transport & Logistics',
  'Information Technology',
  'Professional Services',
  'Healthcare & Pharma',
  'Education & Training',
  'Hospitality & Food',
  'Agriculture & Allied',
  'Textiles & Apparel',
  'Automotive',
  'Electronics & Electricals',
  'Chemicals & Plastics',
  'Financial Services',
  'Media & Advertising',
  'E-commerce',
  'Jewellery & Precious Metals',
  'Other Services',
];
export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD'];

export const COMPANY_TABS = [
  { key: 'basic', label: 'Basic Details' },
  { key: 'contact', label: 'Contact' },
  { key: 'address', label: 'Registered Address' },
];

export const emptyCompanyForm = () => ({
  legalName: '',
  tradeName: '',
  entityType: 'Pvt Ltd',
  industries: [],
  gstin: '',
  state: '',
  incorporationDate: '',
  financialYearStart: '',
  booksBeginDate: '',
  baseCurrency: 'INR',
  country: 'India',
  timeZone: 'Asia/Kolkata',
  officialEmail: '',
  phone: '',
  website: '',
  regAddress1: '',
  regAddress2: '',
  regCity: '',
  regDistrict: '',
  regPincode: '',
});
