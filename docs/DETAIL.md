# MCP Server

Open Settings → MCP Server. Expand Authentication and create a token (no expiry unless selected), store it in your client’s credential store and dismiss the one-time value. Enable the server and choose Start. Copy the running endpoint into the client and authenticate using the Bearer scheme. Keep the loopback address unless secure remote access has been validated.

The gear expands host and port inline. Connected clients shows authenticated activity by credential label. Green indicates use in the last five minutes while running. Remove expiry preserves access and ownership. The worker limit counts active turns. Enable automatic start only if the service should run after relaunch. Check status and recent events before reconnecting. Rotating a token revokes the old credential and changes worker ownership. Stop the service and revoke unused credentials before disabling or removing the bundle.

## Worker questions and images in 0.2.0

The question delay gives an MCP coordinator time to answer before an ordinary worker question appears. Set it in milliseconds, from 0 for immediate display up to 60000. If no answer arrives, the native prompt opens. The delay never exceeds half the configured positive answer timeout. The first accepted answer stays in chat and the pending question closes. Approvals, timed questions, plan reviews and personal conversations keep their existing handling.

Clients can attach up to four PNG or JPEG images to a message. The recipient model must support images. Managed workers accept workspace-relative image paths with file access enabled and the filesystem read scope. All supported prompt routes accept data URLs. Only attach material you want to send to the selected provider.
