# Automatic station backups

The dashboard can run without backups. The optional Linux worker runs outside Docker and checks the mode saved under **Settings → Automatic backups**. A dashboard update alone does not install the worker. Use Python 3.11 or newer with SQLite and util-linux on the hub.

## Set up a new USB station

1. Use the station account that owns the Compose data and releases directories. The worker expects them under `~/weather-station`. Keep the worker and its queue on persistent storage. From the MountainLodge source directory run the following.

   ```sh
   install -d -m 700 ~/weather-backups/auto
   install -m 600 backup.py ~/weather-backups/auto/backup.py
   python3 ~/weather-backups/auto/backup.py
   ```

2. Use `crontab -e` as that account to add the following once. Verify cron runs at boot.

   ```cron
   8,23,38,53 * * * * umask 077; /usr/bin/python3 "$HOME/weather-backups/auto/backup.py" >> "$HOME/weather-backups/auto/run.log" 2>&1
   ```

3. Use a dedicated writable USB volume with a filesystem UUID. Configure the operating system to mount it automatically after boot and reconnection. The worker never formats or mounts storage. Create an empty directory named `WeatherStationBackups` at the root of that volume. Mount the actual partition directly, with its device number visible to Linux. Keep the drive physically secure. Archives contain private station settings and photos in plain form.
4. Open Settings after a dashboard refresh, select **USB flash drive** and save. At the next check the worker pairs with the only mounted USB volume with that directory. The UUID stays in `usb-uuid` on the hub. Unrelated or ambiguous devices are skipped. To replace the drive, disable backups, wait for a check, preserve and rename the old UUID file, then repeat pairing with only the new drive connected.
5. Check **About → Backup status**, verify the checksum using `sha256sum -c` on the matching sidecar in the backup folder and test a restore into an empty directory. Verify again after reboot. Eject safely before removal.

## Modes and recovery

- **Disabled** pauses snapshots and transfers at the next check. An in-progress transfer may finish. Existing backups and queues remain. A clean installation defaults to Disabled.
- **USB flash drive** uses the paired USB directory. A missing drive leaves files queued for retry. If the drive fills up, free space on that drive before retrying.
- **Network server** uses an existing private OpenSSH configuration named `config` beside the worker with host alias `backup`, a pinned host key, restricted upload credentials and a compatible checksum receiver. The receiver accepts an archive name and SHA-256 as arguments, reads the archive on stdin and returns its verified digest. Configure these separately on the host. No credentials pass through the dashboard. Existing network stations retain their mode when no explicit selection has been saved.

The worker creates a compressed data snapshot every six hours with online SQLite backups. It retries up to 16 queued files per check. Each mode has its own queue, receipt and schedule. Returning to a mode resumes its queue. The combined queue pauses new captures at 2 GiB or below 2 GiB free. USB keeps the latest 120 station archives in its dedicated folder. Server retention is managed by the receiver. Only the selected mode reports status. Inspect `status` and `run.log` beside the worker for diagnostics.

For recovery, compare timestamps with any queued or newer live data. Verify checksums and SQLite integrity before restoring. Preserve the current data first and stop collection before replacement. Configure the destination on a replacement hub before enabling the worker. The data archive includes shared settings, histories and photos, but excludes software, browser preferences, drive pairing and remote credentials.

Run `python3 test_backup.py` on Linux to exercise pairing and queue behavior with disposable data and simulated block-device information. The test requires a separate writable /dev/shm filesystem and over 2 GiB free on the home filesystem.
