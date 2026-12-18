import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// App language. `null` follows the device locale when it is English or
/// Amharic. The language pill on the auth screens toggles this provider
/// between [Locale('en')] and [Locale('am')].
final localeProvider = StateProvider<Locale?>((ref) => null);
