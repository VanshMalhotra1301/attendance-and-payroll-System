import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Bhawani Auto Parts — HR, Attendance & Payroll',
    short_name: 'Bhawani HR',
    description:
      'Internal employee attendance, leave, HR records, and deterministic payroll portal for Bhawani Auto Parts Pvt. Ltd.',
    start_url: '/login',
    display: 'standalone',
    background_color: '#0f172a',
    theme_color: '#1e3a8a',
    orientation: 'portrait-primary',
  };
}
