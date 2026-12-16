package com.sonsbarber.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;
import java.util.Random;

/**
 * Sons Barber — Custom Firebase Messaging Service
 *
 * This service runs at the NATIVE level, completely independent of the app's
 * JavaScript / WebView. It is invoked by the Firebase SDK even when the app
 * is fully killed. It:
 *   1. Creates the notification channel on first message (guaranteed before display)
 *   2. Reads the title/body from the FCM DATA payload
 *   3. Builds and shows the notification using NotificationCompat
 *
 * Why a custom service?
 * - The channel 'sons_barber_default' was previously created only in JavaScript,
 *   which never runs when the app is killed.
 * - If the channel doesn't exist when FCM tries to post to it, Android silently
 *   drops the notification.
 * - By creating the channel here (native Java), it exists the moment the first
 *   message ever arrives, regardless of app state.
 */
public class MyFirebaseMessagingService extends FirebaseMessagingService {

    private static final String TAG          = "SonsBarberFCM";
    private static final String CHANNEL_ID   = "high_importance_channel";
    private static final String CHANNEL_NAME = "High Importance Notifications";

    @Override
    public void onMessageReceived(RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);
        Log.d(TAG, "FCM message received. From: " + remoteMessage.getFrom());

        // --- Extract title / body ---
        // We use the DATA payload (sent as strings) so this service handles
        // messages in ALL app states (foreground, background, killed).
        // The 'notification' block would be handled by Firebase SDK automatically
        // when app is in background/killed, but the channel might not exist yet.
        // Using our own handler guarantees correct channel assignment every time.

        String title = "Sons Barber ✂️";
        String body  = "";

        // 1. Try data payload first (always present, our preferred source)
        Map<String, String> data = remoteMessage.getData();
        if (data.containsKey("title")) title = data.get("title");
        if (data.containsKey("body"))  body  = data.get("body");

        // 2. Fall back to notification block if data fields are empty
        if (remoteMessage.getNotification() != null) {
            if ((title == null || title.equals("Sons Barber ✂️")) && remoteMessage.getNotification().getTitle() != null) {
                title = remoteMessage.getNotification().getTitle();
            }
            if ((body == null || body.isEmpty()) && remoteMessage.getNotification().getBody() != null) {
                body = remoteMessage.getNotification().getBody();
            }
        }

        Log.d(TAG, "Displaying notification — title: " + title + " | body: " + body);
        showNotification(title, body != null ? body : "");
    }

    @Override
    public void onNewToken(String token) {
        super.onNewToken(token);
        // Token refresh — the app JS handles saving it to Supabase on next open.
        // For now just log it; the Capacitor plugin will also receive this event.
        Log.d(TAG, "FCM token refreshed: " + token);
    }

    // ── Build and post the notification ──────────────────────────────────────

    private void showNotification(String title, String body) {
        NotificationManager manager =
                (NotificationManager) getSystemService(NOTIFICATION_SERVICE);

        if (manager == null) {
            Log.e(TAG, "NotificationManager is null — cannot show notification");
            return;
        }

        // Create the channel every time — Android is idempotent (no-op if exists)
        createChannel(manager);

        // Tap on notification → open the app
        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        int flags = PendingIntent.FLAG_ONE_SHOT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pendingIntent = PendingIntent.getActivity(
                this, new Random().nextInt(10000), intent, flags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)          // Uses app launcher icon
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setDefaults(NotificationCompat.DEFAULT_ALL)  // sound + vibrate + lights
                .setLights(Color.parseColor("#C9A84C"), 1000, 500)
                .setAutoCancel(true)                          // dismiss on tap
                .setContentIntent(pendingIntent)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC); // show on lock screen

        int notifId = new Random().nextInt(100000);
        manager.notify(notifId, builder.build());
        Log.d(TAG, "Notification posted with id: " + notifId);
    }

    private void createChannel(NotificationManager manager) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return; // channels require API 26+

        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                CHANNEL_NAME,
                NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Appointment, waitlist and promotion updates");
        channel.enableLights(true);
        channel.setLightColor(Color.parseColor("#C9A84C"));
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[]{0, 250, 100, 250});
        channel.setShowBadge(true);
        channel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);

        manager.createNotificationChannel(channel);
        Log.d(TAG, "Notification channel created/confirmed: " + CHANNEL_ID);
    }
}
