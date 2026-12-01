# FLOPPY FRAG dedicated server. Build the project first (npm run build) so dist/ holds server.js + index.html.
#   docker build -t floppy-frag .
#   docker run -d --name floppy-frag -p 8080:8080 floppy-frag
FROM node:24-alpine
WORKDIR /app
COPY dist/ ./dist/
ENV NODE_ENV=production PORT=8080
EXPOSE 8080
USER node
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/server.js"]
