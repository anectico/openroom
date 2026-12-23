# Security

OpenRoom guards confidential documents, so please report problems privately.

## Report a vulnerability

Use **Security → Report a vulnerability** on the
[GitHub repository](https://github.com/anectico/openroom/security/advisories/new). Do not open a public
issue. Include the version, the steps to reproduce and what an attacker gains. Leave out real investor
data, link addresses and credentials.

Reports about access checks, the investor gates, watermarks and stored files, member roles and API keys,
outgoing requests, and backup or restore are the most useful.

## Supported versions

Fixes go into the latest release. Update with `openroom-server update`.

## Known limits

Watermarks and screenshot protection discourage copying; they cannot stop someone photographing a
screen. An investor who may view a document can save what their browser receives. OpenRoom records the
first time a session reads a document's file, including when the file is requested outside the reader.
