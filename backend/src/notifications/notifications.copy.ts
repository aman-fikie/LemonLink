import type { NotificationType } from './notifications.types';

export interface NotificationCopy {
  title: string;
  body: string;
}

/**
 * Short system text for push banners (and a fallback in the API). The Flutter
 * client renders localized sentences from the notification type and ids, so
 * no names or message bodies are stored here.
 */
export function notificationCopy(
  type: NotificationType,
  locale: 'en' | 'am' = 'en',
): NotificationCopy {
  const copy = COPY[type][locale] ?? COPY[type].en;
  return copy;
}

const COPY: Record<
  NotificationType,
  { en: NotificationCopy; am: NotificationCopy }
> = {
  exchange_requested: {
    en: {
      title: 'New Lemon Exchange',
      body: 'You received a new Lemon Exchange request.',
    },
    am: {
      title: 'አዲስ የሎሚ ልውውጥ',
      body: 'አዲስ የሎሚ ልውውጥ ጥያቄ ደርሶዎታል።',
    },
  },
  exchange_accepted: {
    en: {
      title: 'Lemon Exchange accepted',
      body: 'Your Lemon Exchange request was accepted.',
    },
    am: {
      title: 'የሎሚ ልውውጥ ተቀባይነት አግኝቷል',
      body: 'የሎሚ ልውውጥ ጥያቄዎ ተቀባይነት አግኝቷል።',
    },
  },
  exchange_declined: {
    en: {
      title: 'Lemon Exchange declined',
      body: 'Your Lemon Exchange request was declined.',
    },
    am: {
      title: 'የሎሚ ልውውጥ አልተቀበለም',
      body: 'የሎሚ ልውውጥ ጥያቄዎ ተቀባይነት አላገኘም።',
    },
  },
  exchange_cancelled: {
    en: {
      title: 'Lemon Exchange cancelled',
      body: 'A Lemon Exchange request was cancelled.',
    },
    am: {
      title: 'የሎሚ ልውውጥ ተሰርዟል',
      body: 'የሎሚ ልውውጥ ጥያቄ ተሰርዟል።',
    },
  },
  message_received: {
    en: { title: 'New message', body: 'You received a new message.' },
    am: { title: 'አዲስ መልእክት', body: 'አዲስ መልእክት ደርሶዎታል።' },
  },
  group_added: {
    en: { title: 'Added to group', body: 'You were added to a group.' },
    am: { title: 'ወደ ቡድን ተጨምረዋል', body: 'ወደ አዲስ ቡድን ተጨምረዋል።' },
  },
  group_removed: {
    en: {
      title: 'Removed from group',
      body: 'You were removed from a group.',
    },
    am: { title: 'ከቡድን ተወግደዋል', body: 'ከቡድን ተወግደዋል።' },
  },
  missed_call: {
    en: { title: 'Missed call', body: 'You missed a call.' },
    am: { title: 'ያልተመለሰ ጥሪ', body: 'ያልተመለሰ ጥሪ አለዎት።' },
  },
  post_created: {
    en: { title: 'New post', body: 'A connection shared a new post.' },
    am: { title: 'አዲስ ልጥፍ', body: 'አዲስ ልጥፍ ተጋርቷል።' },
  },
  story_created: {
    en: { title: 'New story', body: 'A connection shared a new story.' },
    am: { title: 'አዲስ ታሪክ', body: 'አዲስ ታሪክ ተጋርቷል።' },
  },
  community_requested: {
    en: {
      title: 'New join request',
      body: 'Someone asked to join your community.',
    },
    am: {
      title: 'አዲስ የመቀላቀል ጥያቄ',
      body: 'አንድ ሰው ማህበረሰብዎን ለመቀላቀል ጠይቋል።',
    },
  },
  community_approved: {
    en: {
      title: 'Community request approved',
      body: 'Your request to join a community was approved.',
    },
    am: {
      title: 'የማህበረሰብ ጥያቄ ተቀባይነት አግኝቷል',
      body: 'ማህበረሰቡን ለመቀላቀል ያቀረቡት ጥያቄ ተቀባይነት አግኝቷል።',
    },
  },
  community_rejected: {
    en: {
      title: 'Community request declined',
      body: 'Your request to join a community was declined.',
    },
    am: {
      title: 'የማህበረሰብ ጥያቄ አልተቀበለም',
      body: 'ማህበረሰቡን ለመቀላቀል ያቀረቡት ጥያቄ ተቀባይነት አላገኘም።',
    },
  },
  moderation_action: {
    en: {
      title: 'Moderation update',
      body: 'A moderator took an action related to a report.',
    },
    am: {
      title: 'የክትትል ማስታወሻ',
      body: 'አንድ ተቆጣጣሪ ከሪፖርት ጋር በተያያዘ እርምጃ ወስዷል።',
    },
  },
};
