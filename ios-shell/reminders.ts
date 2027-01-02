// The reminder scheduler both modes share (#1205). `npm run build:shell-rules`
// bundles it into www/reminders.js as the global `HearthReminders` (ADR 0010).
// It is a script of its own because it waits for the phone with a timer, and
// www/rules.js holds only pure rules.
export {
  createPhoneReminders,
  DeviceNotificationsOff,
  DeviceRemindersSuperseded,
  NOTIFICATIONS_OFF,
  PHONE_REMINDER_LIMIT,
  phoneNotifications,
} from "@/lib/phoneReminders";
