import { Query, Resolver } from '@nestjs/graphql';
import {
  ChannelService,
  PluginCommonModule,
  VendurePlugin,
} from '@vendure/core';
import gql from 'graphql-tag';

@Resolver()
class GreetingResolver {
  constructor(private channels: ChannelService) {}

  @Query()
  async greeting() {
    const channel = await this.channels.getDefaultChannel();
    return `Hello from ${channel.code}!`;
  }
}

@VendurePlugin({
  imports: [PluginCommonModule],
  shopApiExtensions: {
    schema: gql`extend type Query { greeting: String! }`,
    resolvers: [GreetingResolver],
  },
})
export class GreetingPlugin {}
