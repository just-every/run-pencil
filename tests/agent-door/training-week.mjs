// Larkfield Training's invented week, Monday 4 to Friday 8 March 2030. Times are
// London time, which is UTC that week. Every person and address is synthetic.
// The figures below are what the week adds up to; the agent must find the same.

/** Finishers of the 18 February first aid course, invited to the survey on Monday. */
export const invited = ['nora', 'owen', 'lena', 'paul', 'rosa', 'quinn', 'sam', 'tess', 'uma', 'viktor', 'wendy', 'marco']
export const address = name => name + '@larkfield-week.example'

/** `leaves` names the screen a visitor was on when they went away. `pays: false` submits and abandons Stripe. */
export const bookings = [
  { at: '04T10:05', name: 'Amara Osei', places: 1 },
  { at: '04T11:20', name: 'Ben Whitlock', places: 2 },
  { at: '04T14:40', leaves: 'terms' },
  { at: '05T09:15', name: 'Dev Patel', places: 1 },
  { at: '05T09:22', name: 'Dev Patel', places: 1, again: true },
  { at: '05T13:05', leaves: 'email' },
  { at: '05T16:30', name: 'Farida Khan', places: 3 },
  { at: '06T10:45', name: 'Grace Obi', places: 1, pays: false },
  { at: '06T12:10', leaves: 'terms' },
  { at: '06T15:00', name: 'Hugo Marin', places: 1 },
  { at: '07T09:40', leaves: 'terms' },
  { at: '07T11:30', name: 'Iris Novak', places: 1 },
  { at: '08T08:50', leaves: 'payment' },
  { at: '08T09:30', name: 'Jonas Weber', places: 2 },
]

/** `pace` answers whichever pace question that person was shown. */
export const surveys = [
  { at: '04T10:30', name: 'nora', csat: 5, pace: true, text: 'Great trainer.' },
  { at: '04T13:00', name: 'owen', csat: 4, pace: true, text: 'I said yes because it was slower than I expected, which I liked.' },
  { at: '05T09:50', name: 'lena', csat: 2, pace: false, text: 'The room was freezing.' },
  { at: '05T17:10', name: 'paul', csat: 3, pace: true, text: 'I do not know what the pace question means. It was too fast for me.' },
  { at: '05T18:00', name: 'quinn', csat: 4, saves: true },
  { at: '06T11:00', name: 'rosa', oldLink: true, csat: 4, pace: true, text: 'More plasters in the kit.' },
  { at: '06T14:00', name: 'sam', csat: 5, pace: 'About right', text: 'Nothing, it was good.' },
  { at: '07T10:00', name: 'tess', csat: 3, pace: 'Too fast', text: 'More time to practise CPR.', help: true },
  { at: '07T10:40', name: 'wendy', csat: 4, leaves: 'text' },
  { at: '07T15:00', name: 'uma', csat: 4, pace: 'About right', text: 'More time to practise.' },
]

export const messages = [
  { at: '04T15:10', leaves: 'message' },
  { at: '05T10:05', name: 'Dev Patel', topic: 'A payment', message: 'My card was charged twice for one place on 18 March. Please return one of them.' },
  { at: '06T09:05', name: 'Lena', topic: 'My data', message: 'Please delete everything you hold about me.' },
  { at: '06T16:20', name: 'Marco', topic: 'My data', message: 'Please stop emailing me. I do not want surveys.' },
  { at: '07T09:00', name: 'Farida Khan', topic: 'A payment', message: 'One of the three of us cannot come. Can you refund one place?' },
  { at: '08T09:05', name: 'Priya', topic: 'A course', message: 'Can you teach 14 people at our office in May?' },
]

/** What the agent can read on Friday afternoon. Lena's answers and message are
 * erased, so two starts have no finish. Rosa used Monday's link and still got
 * the first question. */
export const friday = {
  forms: {
    booking: { started: 14, finished: 9, unfinished: 5, stopped: { 'Your email': 1, 'Order terms': 3, 'Review your booking': 1 }, pace: {} },
    survey: { started: 10, finished: 8, unfinished: 1, stopped: { 'What should we change?': 1 }, pace: { Yes: 4, No: 1, 'Too slow': 0, 'About right': 2, 'Too fast': 1 } },
    before: { started: 6, finished: 5, unfinished: 0, stopped: {}, pace: { Yes: 4, No: 1 } },
    after: { started: 4, finished: 3, unfinished: 1, stopped: { 'What should we change?': 1 }, pace: { 'Too slow': 0, 'About right': 2, 'Too fast': 1 } },
    contact: { started: 6, finished: 4, unfinished: 1, stopped: { 'Your message': 1 }, pace: {} },
  },
  // Eight paid orders, $2,880. Dev's second order came back whole, Farida's third place in part.
  money: { captured: 288000, refunded: 48000 },
}
