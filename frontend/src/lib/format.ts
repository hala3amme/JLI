const fmt = new Intl.DateTimeFormat('ar-JO-u-nu-latn-ca-gregory', { dateStyle: 'medium', timeStyle: 'short' });
const day = new Intl.DateTimeFormat('ar-JO-u-nu-latn-ca-gregory', { dateStyle: 'medium' });
export const formatDateTime = (v: string | Date) => fmt.format(new Date(v));
export const formatDate = (v: string | Date) => day.format(new Date(v));
