export const steps = {
  books: [
    'Mehta Interiors receives invoice INV-0412 for ₹10,000 plus ₹1,800 GST.',
    'Record the ₹5,000 receipt against INV-0412 so it reduces the right balance.',
    'The customer ledger shows ₹6,800 still due on this invoice.',
  ],
  people: [
    'Create an employee record with the joining date, department and reporting manager.',
    'Assign joining tasks and see which documents are still missing.',
    'Send the employee an invitation so they can sign in to their own account.',
  ],
  attendance: [
    'A reader records a 9:12 am arrival. The punch stays linked to the employee and the reader.',
    'Compare the punch with the assigned shift and its grace period before marking a late arrival.',
    'Resolve missing punches and corrections before closing the month for payroll.',
  ],
  payroll: [
    'Check paid days and deductions against the attendance totals for the pay period.',
    'Review the calculated amounts before making payslips available to employees.',
    'Post the approved payroll journal to Books and check the entry against the pay run.',
  ],
};

export const hasExample = slug => Object.hasOwn(steps, slug);
