# Build stage: resolve dependencies and package the Spring Boot application
FROM maven:3.9.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml .
COPY src ./src
# Keep Maven output visible so dependency/network errors are diagnosable.
RUN mvn -B -ntp -DskipTests package

# Runtime stage: use a smaller JRE image
FROM eclipse-temurin:21-jre
WORKDIR /app
RUN useradd -r -u 10001 spring
COPY --from=build /app/target/bancolombia-smart-ai-2.0.0.jar app.jar
USER spring
EXPOSE 8080
ENTRYPOINT ["java","-XX:MaxRAMPercentage=75.0","-jar","/app/app.jar"]
