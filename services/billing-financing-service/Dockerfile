FROM maven:3.9.9-eclipse-temurin-21 AS build
WORKDIR /workspace
COPY pom.xml .
COPY api-gateway/pom.xml api-gateway/pom.xml
COPY auth-service/pom.xml auth-service/pom.xml
COPY streaming-service/pom.xml streaming-service/pom.xml
COPY billing-financing-service/pom.xml billing-financing-service/pom.xml
COPY billing-financing-service/src billing-financing-service/src
RUN mvn -B -pl billing-financing-service -DskipTests package

FROM eclipse-temurin:21-jre-alpine
RUN addgroup -S meridian && adduser -S meridian -G meridian
USER meridian
WORKDIR /app
COPY --from=build /workspace/billing-financing-service/target/billing-financing-service-*.jar app.jar
EXPOSE 8083
ENTRYPOINT ["java", "-XX:+UseZGC", "-jar", "app.jar"]
