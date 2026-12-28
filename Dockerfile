# AnimeVerse — static site + stdlib API server, with Claude features optional.
FROM python:3.12-slim

WORKDIR /app
COPY . .

# Only dependency is the Anthropic SDK (for Identify / Ask / Compare / Chat).
RUN pip install --no-cache-dir anthropic

# Bind to all interfaces inside the container; hosts inject $PORT.
ENV HOST=0.0.0.0 \
    PORT=8080
EXPOSE 8080

# Set ANTHROPIC_API_KEY at runtime to enable the Claude-powered features.
CMD ["python", "server.py"]
