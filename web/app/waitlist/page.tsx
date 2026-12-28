import WaitlistClient from './WaitlistClient'

export const metadata = {
  title: 'הרשמה מוקדמת — Syllo',
  description:
    'האוניברסיטה או התואר שלכם עדיין לא ב־Syllo? הירשמו מראש ונעדכן כשהתואר ייפתח. Join the Syllo waitlist for your university and degree.',
}

export default function WaitlistPage() {
  return <WaitlistClient />
}
