# MCP Server

Open Settings → MCP Server. Expand Authentication and create a token (no expiry unless selected), store it in your client’s credential store and dismiss the one-time value. Enable the server and choose Start. Copy the running endpoint into the client and authenticate using the Bearer scheme. Keep the loopback address unless secure remote access has been validated.

The gear expands host and port inline. Connected clients shows authenticated activity by credential label. Green indicates use in the last five minutes while running. Remove expiry preserves access and ownership. The worker limit counts active turns. Enable automatic start only if the service should run after relaunch. Check status and recent events before reconnecting. Rotating a token revokes the old credential and changes worker ownership. Stop the service and revoke unused credentials before disabling or removing the bundle.
