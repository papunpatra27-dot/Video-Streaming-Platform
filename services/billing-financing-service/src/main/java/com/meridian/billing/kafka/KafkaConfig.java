package com.meridian.billing.kafka;

import org.apache.kafka.clients.admin.NewTopic;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.config.TopicBuilder;

@Configuration
public class KafkaConfig {

  @Bean
  public NewTopic billingEventsTopic() {
    return TopicBuilder.name("meridian.billing.events").partitions(6).replicas(1).build();
  }

  @Bean
  public NewTopic billingDlqTopic() {
    return TopicBuilder.name("meridian.billing.events.dlq").partitions(3).replicas(1).build();
  }
}
