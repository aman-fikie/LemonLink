import 'package:material_ui/material_ui.dart';

DateTime? parseMessageDate(String iso) => DateTime.tryParse(iso)?.toLocal();

/// Message timestamp: localized clock time (12h/24h follows the device).
String formatClockTime(BuildContext context, String iso) {
  final date = parseMessageDate(iso);
  if (date == null) {
    return '';
  }
  return MaterialLocalizations.of(context).formatTimeOfDay(
    TimeOfDay.fromDateTime(date),
    alwaysUse24HourFormat: MediaQuery.alwaysUse24HourFormatOf(context),
  );
}

/// Conversation list timestamp: clock time for today, short date before.
String formatConversationTime(BuildContext context, String iso) {
  final date = parseMessageDate(iso);
  if (date == null) {
    return '';
  }
  final now = DateTime.now();
  final isToday =
      date.year == now.year && date.month == now.month && date.day == now.day;
  if (isToday) {
    return formatClockTime(context, iso);
  }
  return MaterialLocalizations.of(context).formatShortDate(date);
}
