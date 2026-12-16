# SQL Server 2025 with full-text search, which the official image leaves out.
# There is no Arm image: on Apple Silicon this runs the amd64 image under
# Rosetta (Docker Desktop: "Use Rosetta for x86_64/amd64 emulation"). Fine for
# development, not supported by Microsoft for production.
FROM --platform=linux/amd64 mcr.microsoft.com/mssql/server:2025-latest

USER root
# mssql-server-fts comes from Microsoft's package repository for this image's Ubuntu release.
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates gnupg \
 && . /etc/os-release \
 && curl -fsSL https://packages.microsoft.com/keys/microsoft.asc -o /etc/apt/trusted.gpg.d/microsoft.asc \
 && curl -fsSL "https://packages.microsoft.com/config/ubuntu/${VERSION_ID}/mssql-server-2025.list" \
      -o /etc/apt/sources.list.d/mssql-server-2025.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends mssql-server-fts \
 && rm -rf /var/lib/apt/lists/*
USER mssql
